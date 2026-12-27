import { NativeDialog, NativeDialogActions, NativeDialogContent } from './NativeDialog';
import { Icon } from './icons';

export interface MessageOverlaysProps {
  selectedImage: { src: string; alt: string };
  onCloseImage: () => void;
}

export function MessageOverlays({ selectedImage, onCloseImage }: MessageOverlaysProps) {
  return (
    <NativeDialog open onClose={onCloseImage} aria-label="Answer image preview" maxWidth="lg">
      <NativeDialogContent style={{ padding: 8, background: 'var(--wf-bg)' }}>
        <img className="wf-image-preview" src={selectedImage.src} alt={selectedImage.alt} />
      </NativeDialogContent>
      <NativeDialogActions>
        <a className="wf-btn wf-btn-sm" href={selectedImage.src} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
          <Icon name="external" size={16} />Open original
        </a>
        <a className="wf-btn wf-btn-sm" href={selectedImage.src} download style={{ textDecoration: 'none' }}>
          <Icon name="download" size={16} />Download
        </a>
        <button type="button" className="wf-btn wf-btn-sm" onClick={onCloseImage}>Close</button>
      </NativeDialogActions>
    </NativeDialog>
  );
}
