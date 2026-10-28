// Capability interface for the photo library and folder index. Adapters live in modules/media-index.
export { FOLDER_ACCESS_ERROR, isFolderAccessError, mediaIndex } from '../../modules/media-index';
export type {
  FolderInfo,
  FolderScanOptions,
  FolderScanSummary,
  MediaIndex,
  PermissionState,
  PermissionStatus,
  PhotoRef,
  PickFolderOptions,
  ScannedPhoto,
  ScanOptions,
  ScanSummary,
  SourceKind,
} from '../../modules/media-index';
