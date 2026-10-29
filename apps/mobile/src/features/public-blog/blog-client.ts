import {
  PUBLIC_BLOGS_PATH,
  SOCIAL_COMMENTS_PATH,
  SOCIAL_FAVORITES_PATH,
  SOCIAL_FOLLOWS_PATH,
  parsePublicBlogDto,
  parsePublicBlogsResponse,
  parsePublicComment,
  parsePublicCommentsResponse,
  publicBlogCommentsPath,
  publicBlogPath,
  publicBlogsQueryString,
  socialCommentPath,
  type FavoriteResponse,
  type FollowResponse,
  type PublicBlogDto,
  type PublicBlogsQuery,
  type PublicBlogsResponse,
  type PublicCommentDto,
  type PublicCommentsResponse,
} from '@hereandthen/core';

import { ContentApiError, deleteContent, getContent, postContent } from '../public-content';

// The calls of the public blog screen and the map's route and blog tabs (docs/tech-stack.md 7.4).
// Each answer is checked against the contract's shape before the screens see it; a body that is
// not one is a `badResponse`. All of them reject with `ContentApiError`.

type Options = { signal?: AbortSignal };

function checked<T>(value: T | null): T {
  if (value === null) throw new ContentApiError('badResponse');
  return value;
}

/** The public version of a blog; the viewer's flags are filled in when signed in. */
export async function fetchPublicBlog(id: string, options: Options = {}): Promise<PublicBlogDto> {
  const body = await getContent<unknown>(publicBlogPath(id), { ...options, auth: 'optional' });
  return checked(parsePublicBlogDto(body));
}

/** Public blogs whose route meets a box (the map's tabs) or by one author. */
export async function fetchPublicBlogs(
  query: PublicBlogsQuery,
  options: Options = {},
): Promise<PublicBlogsResponse> {
  const body = await getContent<unknown>(
    `${PUBLIC_BLOGS_PATH}?${publicBlogsQueryString(query)}`,
    options,
  );
  return checked(parsePublicBlogsResponse(body));
}

/** One page of comments, newest first. */
export async function fetchComments(
  blogId: string,
  cursor: string | null,
  options: Options = {},
): Promise<PublicCommentsResponse> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const body = await getContent<unknown>(`${publicBlogCommentsPath(blogId)}${query}`, {
    ...options,
    auth: 'optional',
  });
  return checked(parsePublicCommentsResponse(body));
}

/** Writes a comment (the account is needed: 401 is `unauthorized`, 429 is `server` with `rate_limited`). */
export async function sendComment(blogId: string, body: string): Promise<PublicCommentDto> {
  const answer = await postContent<unknown>(SOCIAL_COMMENTS_PATH, { blogId, body });
  return checked(parsePublicComment(answer));
}

export function removeComment(id: string): Promise<{ ok: true }> {
  return deleteContent(socialCommentPath(id));
}

/** Sets whether the signed-in user favorited a blog; the answer has the new count. */
export function setBlogFavorite(blogId: string, favorited: boolean): Promise<FavoriteResponse> {
  return postContent<FavoriteResponse>(SOCIAL_FAVORITES_PATH, {
    kind: 'blog',
    target: blogId,
    favorited,
  });
}

/** Sets whether the signed-in user follows an author. */
export function setFollowing(userId: string, following: boolean): Promise<FollowResponse> {
  return postContent<FollowResponse>(SOCIAL_FOLLOWS_PATH, { userId, following });
}
