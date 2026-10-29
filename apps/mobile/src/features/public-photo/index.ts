// Screens 23, 24 and 25 (#32, docs/tech-stack.md 7.4):
//
//   PublicPhotoScreen   23 公开照片详情, `/public/photo/[id]`
//   PublicUserScreen    24 拍摄者主页, `/public/user/[id]`
//   SameSpotScreen      25 同机位对比, `/public/photo/[id]/same-spot`
//
// They read `GET /public/photos/:id`, `/public/users/:id` and `/public/photos/:id/same-spot`
// through `features/public-content`, and follow with `POST /social/follows`. Link to them with
// `routes.publicPhoto`, `routes.publicUser` and `routes.sameSpot`.
export { PublicPhotoScreen } from './PublicPhotoScreen';
export { PublicUserScreen } from './PublicUserScreen';
export { SameSpotScreen } from './SameSpotScreen';
