// Lazy MUI-free dialog primitives loaded only when a modal dialog (CAPTCHA,
// rename, delete, clear, fork selection, or diagnostic attachment review) opens.
export {
  NativeDialog as Dialog,
  NativeDialogTitle as DialogTitle,
  NativeDialogContent as DialogContent,
  NativeDialogActions as DialogActions,
  NativeTextField as TextField,
  NativeCheckbox as Checkbox,
} from './NativeDialog';
