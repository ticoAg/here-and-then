// Public surface of the Cloud sync feature (docs/tech-stack.md 7.3, 「Cloud 同步与副本（#24）」).
// The engine starts itself (`useCloudSync` in the app shell); screens only read the status.
export { autoSyncNewPhotos } from './auto-sync';
export { useCloudStatus, type CloudStatus } from './cloud-status';
export { requestCloudSync, retryReplica, useCloudSync } from './engine';
