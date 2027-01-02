import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';

const RELEASE_ASSET_VERSION = '2';
const TELEMETRY_SURFACE = 'chatpage';

const addBuildInput = (hash: ReturnType<typeof createHash>, target: string): void => {
  const stats = statSync(target);
  if (stats.isDirectory()) {
    for (const entry of readdirSync(target).sort()) {
      if (entry === '__tests__') continue;
      addBuildInput(hash, path.join(target, entry));
    }
    return;
  }
  hash.update(path.relative(process.cwd(), target));
  hash.update('\0');
  hash.update(readFileSync(target));
  hash.update('\0');
};

/** One deterministic identifier shared by every telemetry event from a build. */
const resolveBuildId = (mode: string, env: Record<string, string>): string => {
  const explicit = process.env.VITE_BUILD_ID?.trim() || env.VITE_BUILD_ID?.trim();
  if (explicit) return explicit.slice(0, 96);

  const hash = createHash('sha256');
  for (const input of ['src', 'public', 'index.html', 'package.json', 'package-lock.json', 'vite.config.ts']) {
    addBuildInput(hash, path.resolve(process.cwd(), input));
  }
  hash.update(mode);
  for (const [key, value] of Object.entries(env).sort(([left], [right]) => left.localeCompare(right))) {
    hash.update(`\0${key}=${value}`);
  }
  return `chatpage-${hash.digest('hex').slice(0, 20)}`;
};

const validateHttpUrl = (name: string, value: string | undefined): string => {
  if (!value) {
    throw new Error(`${name} must be set for production builds.`);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid absolute URL.`);
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`${name} must use http:// or https://.`);
  }

  return url.origin;
};

const validateApiBase = (value: string | undefined): void => {
  if (!value) {
    return;
  }

  if (value.startsWith('/') && !value.startsWith('//')) {
    return;
  }

  validateHttpUrl('VITE_API_BASE', value);
};

const versionStableEntries = (): Plugin => ({
  name: 'version-stable-chatpage-entries',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      let transformed = html
        .replace(
          /\/chatpage\/static\/js\/main\.js(?=["'])/g,
          `/chatpage/static/js/main.js?v=${RELEASE_ASSET_VERSION}`,
        )
        .replace(
          /\/chatpage\/static\/css\/main\.css(?=["'])/g,
          `/chatpage/static/css/main.css?v=${RELEASE_ASSET_VERSION}`,
        );
      let stableStyleSeen = false;
      transformed = transformed.replace(
        /<link\b[^>]*href=["']\/chatpage\/static\/css\/main\.css\?v=2["'][^>]*>/g,
        tag => {
          if (stableStyleSeen) return '';
          stableStyleSeen = true;
          return tag;
        },
      );
      // Walk the static dependencies of the entry's dynamic imports. Record
      // the forum-only hints as inert metadata so release staging can verify
      // the entire graph without racing the standalone editor for bandwidth.
      const entry = bundle?.['static/js/main.js'];
      if (entry?.type !== 'chunk') return transformed;
      const preload = new Set(entry.dynamicImports);
      for (const file of preload) {
        const chunk = bundle?.[file];
        if (chunk?.type === 'chunk') {
          for (const dependency of chunk.imports) preload.add(dependency);
        }
      }
      return {
        html: transformed,
        tags: Array.from(preload)
          .filter(file => file.endsWith('.chunk.js') && !transformed.includes(`/chatpage/${file}`))
          .map(file => /^static\/js\/(?:chatPanels|panels)-/.test(file) ? {
            tag: 'meta',
            attrs: { name: 'wf-chat-embedded-module', content: `/chatpage/${file}` },
            injectTo: 'head' as const,
          } : {
            tag: 'link',
            attrs: { rel: 'modulepreload', crossorigin: true, href: `/chatpage/${file}` },
            injectTo: 'head' as const,
          }),
      };
    },
  },
});

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const testDomain = command === 'build'
    ? validateHttpUrl('VITE_TEST_DOMAIN', env.VITE_TEST_DOMAIN)
    : validateHttpUrl(
        'VITE_TEST_DOMAIN',
        env.VITE_TEST_DOMAIN || 'https://test.windowsforum.com',
      );

  if (command === 'build') {
    validateHttpUrl('VITE_DOMAIN', env.VITE_DOMAIN);
    validateApiBase(env.VITE_API_BASE);
  }

  return {
    plugins: [react(), versionStableEntries()],
    define: {
      __WF_BUILD_ID__: JSON.stringify(resolveBuildId(mode, env)),
      __WF_SURFACE__: JSON.stringify(TELEMETRY_SURFACE),
    },
    base: '/chatpage/',
    resolve: {
      alias: {
        src: path.resolve(import.meta.dirname, 'src'),
      },
    },
    server: {
      proxy: {
        '^/(chat|tts)\\.php$': {
          target: testDomain,
          changeOrigin: true,
          secure: true,
          cookieDomainRewrite: '',
        },
      },
    },
    build: {
      target: 'es2022',
      modulePreload: {
        // Both HTML hosts emit explicit module hints. A browser that ignores
        // them can still load the module graph through native import().
        polyfill: false,
        resolveDependencies(file, deps, { hostId, hostType }) {
          // main.js owns the complete standalone and XenForo preload graph.
          // Later imports already have this graph. Only hint additional children
          // (e.g. the dialog primitives), not the dynamic import itself.
          if (hostType === 'html' || hostId === 'static/js/main.js') return deps;
          return deps.filter(dep => dep !== file && !/^static\/js\/(?:app|ChatWindow|runtime|rolldown-runtime|vendor)-/.test(dep));
        },
      },
      outDir: 'dist',
      sourcemap: false,
      cssCodeSplit: false,
      rollupOptions: {
        output: {
          entryFileNames: 'static/js/main.js',
          chunkFileNames: 'static/js/[name]-[hash].chunk.js',
          assetFileNames: (assetInfo) => {
            if (assetInfo.name?.endsWith('.css')) {
              return 'static/css/main.css';
            }
            return 'static/media/[name]-[hash][extname]';
          },
          codeSplitting: {
            groups: [
              // Keep shared bootstrap imports hashed. Lazy routes must never
              // import the stable main.js entry, even for the PWA singleton.
              { name: 'runtime', priority: 40, test: id => id === '\0vite/preload-helper.js' || /\/src\/services\/pwa\.ts$/.test(id) },
              { name: 'vendor', priority: 50, test: /node_modules\/(react|react-dom)\// },
              // Follow the shell's static imports first, then the composer's.
              { name: 'app', priority: 10, test: /\/src\/index\.tsx$/ },
              // Message and the menus share the menu keys. In Message, the menus
              // would make an empty chat download the rich text renderer.
              { name: 'ChatWindow', priority: 5, test: /\/src\/(components\/ChatWindow\.tsx|utils\/menuFocus\.ts)$/ },
              // A forum worker can claim the page between a modulepreload
              // and its import. Ship Markdown with its lazy renderer so
              // WebKit never downloads the parser twice during that handoff.
              // The read-only snapshot always requests the same renderer.
              { name: 'Message', test: /\/src\/(?:components\/(?:SharedChatView|Message)\.tsx|utils\/helpers\.ts)$/ },
              {
                name: 'panels',
                test: /\/src\/components\/(chatPanels\.ts|ConversationSidebar\.tsx|ChatHeaderOverlays\.tsx|TemporaryChat\.tsx)$/,
                includeDependenciesRecursively: false,
              },
              // The file picker and every modal dialog share these primitives. Keep
              // them out of the panels, which must survive a failed download here.
              // Image review is only opened from the attachment tray. Share its
              // lazy chunk to avoid a second download when reviewing a screenshot.
              { name: 'AttachmentTray', priority: 4, test: /\/src\/components\/(AttachmentTray\.tsx|ImageReview\.tsx|MessageOverlays\.tsx|chatDialogs\.ts)$/ },
              // Compress related dialogs together. Keep their dependencies in
              // shared chunks so these optional routes stay off the startup path.
              {
                name: 'PreferencesDialog',
                test: /\/src\/(components\/(ManagementHeading|ExportChoice|(AccountData|ShareLinks|Preferences|ExportConversation(Collection)?)Dialog)\.tsx|services\/conversationExport\.ts)$/,
                includeDependenciesRecursively: false,
              },
            ],
          },
        },
      },
    },
  };
});
