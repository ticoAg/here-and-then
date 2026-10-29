// What the M4 screens that read the public content API share (docs/tech-stack.md 7.4):
//
//   getContent, postContent, deleteContent   the JSON client, failing with ContentApiError
//   contentApiAvailable                      whether the build has a server
//
// Image URLs come from `publicImageUrl` of features/explore.
export {
  ContentApiError,
  contentApiAvailable,
  deleteContent,
  getContent,
  postContent,
  type ContentErrorKind,
} from './api-client';
