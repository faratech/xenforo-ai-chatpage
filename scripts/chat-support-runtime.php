<?php

declare(strict_types=1);

/** Runtime helpers loaded only by chat.php; every lookup binds owner and identifier. */
require_once __DIR__ . '/chat-support-contract.php';

function wfChatSupportFlags(): array
{
    static $flags;
    if (isset($flags)) return $flags;
    // Match host precedence: environment, then secrets file, then non-secret config.
    $values = [];
    foreach (['/web/.env', '/web/.config'] as $file) {
        $lines = @file($file, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
        foreach ($lines as $line) {
            if (str_starts_with(ltrim($line), '#') || !str_contains($line, '=')) continue;
            [$key, $value] = explode('=', $line, 2);
            $key = trim($key);
            if (!array_key_exists($key, $values)) $values[$key] = trim(trim($value), "\"'");
        }
    }
    $flags = [];
    foreach (['diagnostics' => 'DIAGNOSTICS', 'branches' => 'BRANCHES'] as $feature => $name) {
        $key = 'CHATPAGE_' . $name . '_ENABLED';
        $environment = getenv($key);
        $flags[$feature] = in_array(strtolower((string)($environment === false ? ($values[$key] ?? '') : $environment)), ['1', 'true', 'yes', 'on'], true);
    }
    // Enabling the rollout before its migration fails closed, including capabilities.
    if (in_array(true, $flags, true) && !wfChatSupportSchemaReady()) $flags = array_fill_keys(array_keys($flags), false);
    // The host advertises new options only after installing their versioned request handlers.
    if (defined('WF_CHAT_MODE_FEATURES')) {
        foreach (WF_CHAT_MODE_FEATURES as $feature) {
            $key = 'CHATPAGE_' . strtoupper($feature) . '_ENABLED';
            $value = getenv($key);
            $flags[$feature] = in_array(strtolower((string)($value === false ? ($values[$key] ?? 'on') : $value)),
                ['1', 'true', 'yes', 'on'], true);
        }
    }
    if (function_exists('wfWorkspaceFlags')) $flags = wfWorkspaceFlags($flags);
    return $flags;
}

function wfChatSupportSchemaReady(): bool
{
    static $ready;
    if (isset($ready)) return $ready;
    try {
        foreach (['openai_chatpage_conversation_context', 'openai_chatpage_response_details'] as $table) {
            if (!\XF::db()->fetchOne('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [$table])) return $ready = false;
        }
        return $ready = true;
    } catch (\Throwable $e) {
        return $ready = false;
    }
}

function wfChatSupportConversationMetadata(int $owner, string $conversationId): array
{
    if (!wfChatSupportSchemaReady()) return [];
    $row = \XF::db()->fetchRow('SELECT lineage_json FROM openai_chatpage_conversation_context WHERE owner_user_id = ? AND client_conversation_id = ?', [$owner, $conversationId]);
    return $row ? wfChatSupportContextMetadata($row) : [];
}

/** Resolve exactly the IDs left after dropping the inventory cursor lookahead. */
function wfChatSupportPageMetadata(int $owner, array $ids): array
{
    if (!$ids || !wfChatSupportSchemaReady()) return [];
    if (count($ids) > 50) throw new InvalidArgumentException('History page exceeds the limit');
    $slots = implode(',', array_fill(0, count($ids), '?'));
    $rows = \XF::db()->fetchAll("
        SELECT client_conversation_id, lineage_json FROM openai_chatpage_conversation_context
        WHERE owner_user_id = ? AND client_conversation_id IN ($slots)
    ", [$owner, ...$ids]);
    $map = [];
    foreach ($rows as $row) {
        $map[$row['client_conversation_id']] = wfChatSupportContextMetadata($row);
    }
    return $map;
}

function wfChatSupportContextMetadata(array $row): array
{
    $out = ['mode' => 'chat'];
    $lineage = wfChatSupportNormalizeLineage(wfChatProductDecodeJson($row['lineage_json'] ?? ''));
    if ($lineage !== null) $out['lineage'] = $lineage;
    return $out;
}

function wfChatSupportConversationDetails(int $owner, string $conversationId): array
{
    if (!wfChatSupportSchemaReady()) return [];
    $rows = \XF::db()->fetchAll('SELECT turn_id, details_json FROM openai_chatpage_response_details WHERE owner_user_id = ? AND client_conversation_id = ? ORDER BY created_at_ms DESC LIMIT 250', [$owner, $conversationId]);
    $details = [];
    foreach ($rows as $row) $details[(string)$row['turn_id']] = wfChatSupportFilterPrivateDetails($owner, $conversationId, wfChatProductDecodeJson($row['details_json']));
    return $details;
}

function wfChatSupportDetailsFromEvents(array $events): array
{
    $out = [];
    foreach ($events as $event) {
        $event = is_array($event) ? wfChatSupportNormalizeEvent($event) : null;
        if ($event === null) continue;
        if ($event['type'] === 'chat.context') $out['context'] = $event['context'];
        if ($event['type'] === 'chat.evidence') {
            foreach ($event['evidence'] as $item) $out['evidence'][$item['id']] = $item;
        }
    }
    if (isset($out['evidence'])) $out['evidence'] = array_values(array_slice($out['evidence'], 0, 20));
    return $out;
}

/** Support cases were removed on 2026-12-16; tabs opened before then may still ask. */
const WF_CHAT_SUPPORT_RETIRED_ACTIONS = [
    'listSupportCases', 'getSupportCase', 'upsertSupportCase', 'deleteSupportCase',
    'updateSupportCaseProgress', 'getConversationDetails',
];

function wfChatSupportRespondRetired(): void
{
    respond(['error' => 'Support cases are no longer available. Reload the page and start a new chat.', 'code' => 'feature_unavailable'], 410);
}

/** An old tab's case turn is refused, never quietly answered without its case. */
function wfChatSupportRefuseCaseTurn(array $input): void
{
    if (($input['mode'] ?? 'chat') !== 'chat' || isset($input['support_case_id'])) wfChatSupportRespondRetired();
}

/** Called under the conversation lease: response details are stored only beside this row. */
function wfChatSupportRememberConversation(int $owner, string $conversationId): void
{
    if ($owner <= 0 || !wfChatSupportSchemaReady()) return;
    $db = \XF::db();
    if ((int)$db->fetchOne('SELECT GET_LOCK(?, 5)', ['wf-chat-product:' . $owner]) !== 1) throw new \RuntimeException('Support coordination is busy');
    try {
        $db->query("INSERT IGNORE INTO openai_chatpage_conversation_context (owner_user_id, client_conversation_id, mode, support_case_id, lineage_json, created_at_ms) VALUES (?, ?, 'chat', NULL, NULL, ?)", [$owner, $conversationId, wfChatProductNowMs()]);
    } finally {
        $db->fetchOne('SELECT RELEASE_LOCK(?)', ['wf-chat-product:' . $owner]);
    }
}

function wfChatSupportTryHandleAction(string $action, array $input, $visitor, string $identityId): bool
{
    if ($action === 'getChatCapabilities') respond(wfChatSupportCapabilities(wfChatSupportFlags()));
    if (in_array($action, WF_CHAT_SUPPORT_RETIRED_ACTIONS, true)) wfChatSupportRespondRetired();
    if ($action !== 'forkConversation') return false;
    $owner = wfChatProductRequireMember($visitor);
    wfChatProductRequireCsrf($input);
    if (!wfChatSupportFlags()['branches']) respond(['error' => 'This feature is unavailable.', 'code' => 'feature_unavailable'], 503);
    $db = \XF::db();
    wfChatProductAcquireMemberMutationLock($db, $owner);
    wfChatProductRequireRate($identityId, 'conversation-fork', 60);
    wfChatSupportForkConversation($input, $owner, $db);
    return true;
}

function wfChatSupportForkConversation(array $input, int $owner, $db): void
{
    $sourceId = wfChatProductConversationId($input['source_conversation_id'] ?? null);
    $revision = wfChatProductExpectedRevision($input['expected_revision'] ?? null, false);
    $messageId = wfChatProductNormalizeOpaqueId($input['fork_message_id'] ?? null, 160);
    $kind = $input['kind'] ?? null;
    $selected = wfChatProductNormalizeIdList($input['attachment_ids'] ?? [], 'wfChatProductAttachmentId', 4);
    if ($sourceId === null || $revision === null || $messageId === null || $selected === null
        || !in_array($kind, ['branch', 'edit', 'regenerate'], true)) respond(['error' => 'Invalid branch request.', 'code' => 'invalid_request'], 400);
    $createdFiles = [];
    try {
        $db->beginTransaction();
        $source = $db->fetchRow('SELECT * FROM openai_chatpage_saved_conversations WHERE owner_user_id = ? AND client_conversation_id = ? FOR UPDATE', [$owner, $sourceId]);
        if (!$source) { $db->rollback(); respond(['error' => 'Conversation not found.', 'code' => 'not_found'], 404); }
        if ((int)$source['revision'] !== $revision) { $db->rollback(); wfChatProductRevisionConflict((int)$source['revision']); }
        $messages = array_values(array_filter(wfChatProductDecodeJson($source['messages_json']), 'wfChatProductIsTranscriptMessage'));
        $prefix = wfChatSupportForkPrefix($messages, $messageId, $kind);
        if ($prefix === null) { $db->rollback(); respond(['error' => 'Fork message not found or unsuitable.', 'code' => 'invalid_fork_message'], 400); }
        if ((int)$db->fetchOne('SELECT COUNT(*) FROM openai_chatpage_saved_conversations WHERE owner_user_id = ?', [$owner]) >= WF_CHAT_PRODUCT_MAX_SAVED_CONVERSATIONS) {
            $db->rollback(); respond(['error' => 'Cloud history is full. Delete an older chat before creating an alternative.', 'code' => 'saved_conversation_limit'], 409);
        }
        $destinationId = 'conv_' . wfChatProductNowMs() . '_' . bin2hex(random_bytes(8));
        $metadata = wfChatSupportConversationMetadata($owner, $sourceId);
        $lineage = ['parent_conversation_id' => $sourceId, 'fork_message_id' => $messageId,
            'family_id' => $metadata['lineage']['family_id'] ?? $sourceId];
        $referenced = [];
        foreach ($messages as $message) foreach ($message['attachments'] ?? [] as $attachment) $referenced[$attachment['id'] ?? ''] = true;
        $rows = [];
        $additionalBytes = 0;
        $textBytes = 0;
        $imageBytes = 0;
        foreach ($selected as $attachmentId) {
            $row = $db->fetchRow("SELECT * FROM openai_chatpage_attachments WHERE owner_user_id = ? AND attachment_id = ? AND status = 'ready' AND expires_at > ? FOR UPDATE", [$owner, $attachmentId, time()]);
            if (!$row || (($row['client_conversation_id'] ?? null) !== $sourceId && !isset($referenced[$attachmentId]))
                || (function_exists('wfStagingPending') && wfStagingPending($db, $owner, $attachmentId))) {
                throw new \InvalidArgumentException('An attachment is not available to the source conversation');
            }
            if (($row['client_conversation_id'] ?? null) !== null && $row['client_conversation_id'] !== $sourceId) throw new \InvalidArgumentException('An attachment belongs to another conversation');
            $path = wfChatProductSecureAttachmentPath($row['storage_key'], true);
            if ($path === null || filesize($path) !== (int)$row['size_bytes']
                || !hash_equals($row['sha256'], (string)hash_file('sha256', $path))) throw new \InvalidArgumentException('An attachment could not be verified');
            $additionalBytes += (int)$row['size_bytes'];
            if ($row['attachment_kind'] === 'text') $textBytes += (int)$row['size_bytes'];
            elseif ($row['attachment_kind'] === 'image') $imageBytes += (int)$row['size_bytes'];
            else throw new \InvalidArgumentException('An attachment type is unavailable');
            if ($textBytes > CHAT_ATTACHMENT_MAX_TEXT_BYTES || $imageBytes > CHAT_ATTACHMENT_MAX_TOTAL_IMAGE_BYTES) throw new \InvalidArgumentException('Selected attachments exceed the per-turn context budget');
            $rows[] = [$row, $path];
        }
        $activeBytes = (int)$db->fetchOne("SELECT COALESCE(SUM(size_bytes), 0) FROM openai_chatpage_attachments WHERE owner_user_id = ? AND status IN ('pending', 'ready') AND expires_at > ?", [$owner, time()]);
        if ($activeBytes + $additionalBytes > WF_CHAT_PRODUCT_MAX_ACTIVE_ATTACHMENT_BYTES) throw new \InvalidArgumentException('Attachment storage is full; deselect files or remove an older upload');
        $clones = [];
        $nowMs = wfChatProductNowMs();
        foreach ($rows as [$row, $sourcePath]) {
            $id = 'att_' . bin2hex(random_bytes(16));
            $directory = CHAT_ATTACHMENT_ROOT . '/' . substr($id, 4, 2);
            if ((!is_dir($directory) && !mkdir($directory, 0700)) || is_link($directory)) throw new \RuntimeException('Could not prepare attachment directory');
            $key = substr($id, 4, 2) . '/' . $id . '.bin';
            $destinationPath = wfChatProductSecureAttachmentPath($key, false);
            if ($destinationPath === null) throw new \RuntimeException('Invalid attachment destination');
            // Exclusive creation prevents accidental overwrite even in the improbable event of a random collision.
            $in = fopen($sourcePath, 'rb');
            $out = fopen($destinationPath, 'xb');
            if ($out !== false) $createdFiles[] = $destinationPath;
            if ($in === false || $out === false) {
                if (is_resource($in)) fclose($in);
                if (is_resource($out)) fclose($out);
                throw new \RuntimeException('Could not copy attachment');
            }
            $copied = stream_copy_to_stream($in, $out);
            fclose($in); fclose($out);
            if ($copied !== (int)$row['size_bytes'] || !chmod($destinationPath, 0600)
                || !hash_equals($row['sha256'], (string)hash_file('sha256', $destinationPath))) throw new \RuntimeException('Could not verify attachment copy');
            $expiry = time() + CHAT_ATTACHMENT_DEFAULT_TTL;
            $db->query("INSERT INTO openai_chatpage_attachments (attachment_id, owner_user_id, client_conversation_id, storage_key, original_name, mime_type, attachment_kind, size_bytes, sha256, status, expires_at, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)",
                [$id, $owner, $destinationId, $key, $row['original_name'], $row['mime_type'], $row['attachment_kind'], $row['size_bytes'], $row['sha256'], $expiry, $nowMs, $nowMs]);
            $sourceHandle = $row['attachment_id'];
            $row['attachment_id'] = $id;
            $row['expires_at'] = $expiry;
            $clones[$sourceHandle] = wfChatProductAttachmentPublic($row);
        }
        foreach ($prefix as &$message) {
            unset($message['details']);
            $attachments = [];
            foreach ($message['attachments'] ?? [] as $attachment) {
                if (isset($clones[$attachment['id'] ?? ''])) $attachments[] = array_intersect_key($clones[$attachment['id']], array_flip(['id', 'name', 'mime', 'size']));
            }
            if ($attachments) $message['attachments'] = $attachments;
            else unset($message['attachments']);
            // Private diagnostic references and response IDs belong to the source response.
            unset($message['responseId'], $message['turnId']);
            if (isset($message['annotations'])) $message['annotations'] = array_values(array_filter($message['annotations'], static fn(array $annotation): bool => ($annotation['type'] ?? '') === 'url_citation'));
        }
        unset($message);
        $db->query('INSERT INTO openai_chatpage_saved_conversations (owner_user_id, client_conversation_id, revision, title, messages_json, message_count, created_at_ms, updated_at_ms) VALUES (?, ?, 1, ?, ?, ?, ?, ?)',
            [$owner, $destinationId, $source['title'], wfChatProductEncodeJson($prefix), count($prefix), $nowMs, $nowMs]);
        $db->query('INSERT INTO openai_chatpage_conversation_context (owner_user_id, client_conversation_id, mode, support_case_id, lineage_json, created_at_ms) VALUES (?, ?, ?, NULL, ?, ?)',
            [$owner, $destinationId, 'chat', wfChatProductEncodeJson($lineage), $nowMs]);
        $row = ['owner_user_id' => $owner, 'client_conversation_id' => $destinationId,
            'title' => $source['title'], 'revision' => 1, 'metadata_revision' => 0,
            'messages_json' => wfChatProductEncodeJson($prefix), 'message_count' => count($prefix),
            'created_at_ms' => $nowMs, 'updated_at_ms' => $nowMs];
        $mapping = [];
        foreach ($clones as $sourceHandle => $attachment) $mapping[] = ['source_id' => $sourceHandle, 'attachment' => $attachment];
        $payload = ['success' => true, 'conversation' => wfChatProductSavedConversation($row, true), 'attachments' => $mapping];
        $db->commit();
        respond($payload, 201);
    } catch (\Throwable $e) {
        $db->rollback();
        foreach ($createdFiles as $path) @unlink($path);
        logErr('Conversation fork failed: ' . $e->getMessage());
        respond(['error' => $e instanceof \InvalidArgumentException ? $e->getMessage() : 'Could not create the alternative conversation.',
            'code' => $e instanceof \InvalidArgumentException ? 'fork_attachment_unavailable' : 'storage_unavailable'], $e instanceof \InvalidArgumentException ? 409 : 503);
    }
}

function wfChatSupportPersistDetails(int $owner, string $conversationId, string $turnId, ?string $responseId, array $events, ?callable $ownsTurn = null): void
{
    if ($owner <= 0 || !wfChatSupportSchemaReady()) return;
    $details = wfChatSupportDetailsFromEvents($events);
    if (!$details) return;
    $db = \XF::db();
    if ((int)$db->fetchOne('SELECT GET_LOCK(?, 5)', ['wf-chat-product:' . $owner]) !== 1) throw new \RuntimeException('Support persistence coordination is busy');
    try {
        // A worker can lose its lease between stream completion and this
        // lock. A subsequent clear may already have removed these details.
        if ($ownsTurn && !$ownsTurn()) return;
        if (!wfChatSupportConversationMetadata($owner, $conversationId)) return;
        // An in-flight provider response may complete after account or chat deletion.
        // Never resurrect private context after the deletion guard was committed.
        if ($db->fetchOne('SELECT 1 FROM openai_chatpage_conversation_tombstones WHERE owner_user_id = ? AND conversation_id_hash = ? AND expires_at > ?', [$owner, wfChatProductConversationIdHash($conversationId), time()])) return;
        $db->query('INSERT INTO openai_chatpage_response_details (owner_user_id, client_conversation_id, turn_id, response_id, details_json, created_at_ms) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE details_json = VALUES(details_json), response_id = VALUES(response_id)',
            [$owner, $conversationId, $turnId, $responseId, wfChatProductEncodeJson($details), wfChatProductNowMs()]);
        $stale = $db->fetchAllColumn('SELECT turn_id FROM openai_chatpage_response_details WHERE owner_user_id = ? AND client_conversation_id = ? ORDER BY created_at_ms DESC, turn_id DESC LIMIT 1000 OFFSET 250', [$owner, $conversationId]);
        foreach ($stale as $id) $db->query('DELETE FROM openai_chatpage_response_details WHERE owner_user_id = ? AND client_conversation_id = ? AND turn_id = ?', [$owner, $conversationId, $id]);
    } finally {
        $db->fetchOne('SELECT RELEASE_LOCK(?)', ['wf-chat-product:' . $owner]);
    }
}

/** Revalidate private diagnostic references when reading old saved details. */
function wfChatSupportFilterPrivateDetails(int $owner, string $conversationId, array $details): array
{
    if (!isset($details['evidence']) || !is_array($details['evidence'])) return $details;
    $evidence = wfChatSupportNormalizeEvidence($details['evidence']) ?? [];
    $filtered = [];
    foreach ($evidence as $item) {
        if ($item['kind'] !== 'diagnostic') { $filtered[] = $item; continue; }
        $id = $item['attachment_id'] ?? null;
        if ($id === null) continue;
        $row = \XF::db()->fetchRow("SELECT client_conversation_id FROM openai_chatpage_attachments WHERE owner_user_id = ? AND attachment_id = ? AND status = 'ready' AND expires_at > ?", [$owner, $id, time()]);
        if (!$row || ($row['client_conversation_id'] !== null && $row['client_conversation_id'] !== $conversationId)) continue;
        // Diagnostic snippets are rendered only from the reviewed local file preview.
        unset($item['excerpt']);
        $filtered[] = $item;
    }
    $details['evidence'] = $filtered;
    return $details;
}
