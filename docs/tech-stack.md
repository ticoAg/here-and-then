# HereAndThen 技术选型

状态：v3 草案，2026-10-28。本文是 HereAndThen 移动端和后端的框架与技术选型标准。新增依赖、替换本文中的选型、或偏离本文的抽象规则，都要先修改本文。

相关材料：[HereAndThen 产品功能说明](https://claude.ai/artifact/SqJ1EdM4n7XUMnvKULAMpe)、[HereAndThen 移动端原型](https://claude.ai/artifact/KBJYDvf1uygHhyCfY5awGa)。

v3 相对 v2 的变化：前期只做小范围使用（团队自己和朋友），暂不处理各市场的数据合规问题，因此取消 v2 的 `global` 和 `cn` 双区域架构。后端改为全部部署在 Cloudflare。地图改用 OpenStreetMap 数据，POI 也改用基于 OpenStreetMap 的服务。只做通用 Android，不考虑 HarmonyOS 等其他系统。以后正式进入有合规要求的市场时，按第 11 节扩展。

## 1. 前提与约束

| 项 | 决定 | 对技术的影响 |
|---|---|---|
| 阶段 | 前期小范围使用：团队自己和朋友 | 用户量小，优先选择零运维、按量计费的托管服务；暂不做数据驻留、应用商店合规和内容审核 |
| 用户分布 | 可能在中国、日本、欧洲、美洲、澳洲 | 只用一套后端；坐标统一为 WGS-84 |
| 团队 | 洛杉矶 | — |
| 平台 | 先做通用 Android，iOS 以后做；不考虑 HarmonyOS NEXT 等其他系统 | 业务代码和第三方库必须能在 iOS 上运行；平台相关代码只放在适配层（第 5 节） |
| Google 服务 | 核心功能不能强依赖 Google Play 服务 | 朋友中可能有人用没有 Google 服务的国行手机；同一个 APK 要能在这类手机上使用核心功能 |
| 原则 | 优先使用成熟组件 | 只有在没有成熟组件、或现有组件不满足性能或隐私要求时，才自写原生代码 |

## 2. 结论

移动端使用 **React Native + Expo**，语言为 TypeScript。现成组件不能满足的能力，用 **Expo Modules API** 写本地原生模块：现在只写 Kotlin（Android），以后补 Swift（iOS）。后端全部部署在 **Cloudflare**：Workers + Hono + D1 + R2。

选择理由如下：

1. 产品的核心难点在任何跨端框架里都要写原生代码，包括相册只读索引、批量读取 EXIF 朝向、行程轨迹和 P2P 传输。框架决定的是其余约 60–70% 的界面和业务代码。
2. 公开游记、路线和地点页以后需要 Web 页面。用 TypeScript 时，App、Web 页面和 Workers 后端可以共用领域模型、事件聚类算法、隐私区域判断和游记 Schema。
3. Expo 的工具链完整：Continuous Native Generation、EAS Build/Update，以及内部分发安装包，适合前期直接把 APK 发给朋友安装。
4. Cloudflare 不需要管理服务器，小规模使用时成本很低；Hono 原生支持 Workers；D1 和 App 本地都用 SQLite，同步逻辑可以简单一些。

被否决的方案：

| 方案 | 否决原因 |
|---|---|
| Flutter | 可行。它的主要优势是 photo_manager，但本项目必须自写批量 EXIF 读取，这项优势被抵消；Dart 不能和 Web、Workers 后端共享代码 |
| Kotlin Multiplatform + Compose Multiplatform | Android 体验最好，但 iOS 端的地图、富文本编辑器和媒体组件生态较薄；Web 页面也不能共享 |
| Android、iOS 各写一套原生 | 工作量约为 1.8–2 倍，iOS 阶段相当于重写 |
| 后端用 Postgres/PostGIS（自运营或 Supabase） | 前期数据量小，D1 加经纬度范围索引已经够用；Cloudflare 一个平台就能覆盖 API、数据库、对象存储和图片处理，运维最少 |

## 3. 技术栈

版本原则：初始化工程时使用最新稳定的 Expo SDK。撰写本文时，Expo SDK 56 对应 React Native 0.85，Expo 的 SDK 56 发布说明中已经提到 SDK 57。M0 开工时（2026-10-28）npm 上的 `latest` 已是 Expo SDK 58（React Native 0.88、React 19.3、TypeScript 6.0），工程按 SDK 58 初始化。具体版本以 `package.json` 和 lock 文件为准。只启用 New Architecture。

### 3.1 App 基础

| 领域 | 选型 | 说明 |
|---|---|---|
| 框架 | Expo（CNG、prebuild）+ React Native New Architecture | 不手工维护 `android/`、`ios/` 目录，原生配置写在 config plugin 里 |
| 语言 | TypeScript（strict）；原生模块用 Kotlin，以后加 Swift | — |
| 路由 | Expo Router | 底部五个入口：地图、旅程、＋、图库、我的 |
| 状态 | 本地数据用 Drizzle `useLiveQuery`；服务端数据用 TanStack Query；纯界面状态用 Zustand | 不引入 Redux |
| 动画和手势 | react-native-reanimated 4.7（配 react-native-worklets 0.13）、react-native-gesture-handler 2.33 | M1 已接入，为底部面板而装。gesture-handler 固定在 2.x（npm 的 `legacy` 标签）：Expo SDK 58 默认的 3.x 去掉了 `Gesture.Pan()` 和 `GestureDetector` 的旧接口，而 @gorhom/bottom-sheet 5.2 仍然使用它们；底部面板升级到支持 3.x 的版本后再换。根组件由使用手势的页面自己包一层 `GestureHandlerRootView`（目前只有地图页） |
| 底部面板 | @gorhom/bottom-sheet 5.2 | 地图底部面板（两档高度：只显示标题 / 完整）和图层与筛选菜单（`BottomSheetModal`）。M1 已接入 |
| 矢量图形 | react-native-svg 15.16 | MIT，Android 和 iOS 通用，Expo 内置版本。M1 已接入：按朝向查看的罗盘扇形（环形扇面无法用普通 View 画出）和地图图例 |
| 列表 | @shopify/flash-list（2.x，仅新架构） | 图库网格、时间轴、事件列表。M1 已接入：图库和时间轴把分组结果拍平成一维列表（月份标题、一行四格、日期标题），长的一天也能虚拟化 |
| 图片 | expo-image | 支持 `content://`（Android）和以后的 `ph://`（iOS），带磁盘缓存。M1 已接入：缩略图 URI 来自 `mediaIndex.getThumbnailUri`（256 px），`features/gallery/thumbnails.ts` 限制同时请求数（4 个，后请求的先处理）、格子滑出屏幕时撤回请求，并在内存中记住已解析的 URI（LRU，4000 条） |
| 国际化 | i18next + react-i18next + expo-localization；日期和数字格式用 `Intl` | 首批语言为英文、简体中文、日文；距离单位按地区切换（美国用英里和英尺）。资源按功能分命名空间，约定见第 7.1 节。M1 已接入 |
| 包管理 | pnpm workspaces 单仓库 | 见第 7 节。pnpm 12 默认拦截依赖的安装脚本，需要运行脚本的包（esbuild、workerd、unrs-resolver）登记在 `pnpm-workspace.yaml` 的 `allowBuilds` |
| 图标 | @expo/vector-icons | 底部标签栏图标；MIT；Expo 官方维护，Android 和 iOS 通用 |
| 界面状态 | zustand | 扫描进度、应用设置等与界面无关的内存状态；MIT，Android 和 iOS 通用，无原生代码。M1 已接入 |
| 字体 | IBM Plex Mono（SIL OFL 1.1），数字和技术文本用 | 不是 npm 依赖：两个字重的 TTF 放在 `apps/mobile/assets/fonts`，由 expo-font 的 config plugin 在构建时嵌入原生工程（`app.json`）。没有采用 `@expo-google-fonts/ibm-plex-mono`：它最近一次发布是 2025-09，不满足第 8 节第 4 条。中文和日文用系统字体 |

### 3.2 数据与本地存储

| 领域 | 选型 | 说明 |
|---|---|---|
| 本地数据库 | expo-sqlite（WAL）+ Drizzle ORM 及其迁移 | 全部索引、主题、记录、POI 缓存和事件都存在本机 |
| 全文与模糊搜索 | SQLite FTS5，并预先计算搜索列（`packages/core` 的 `buildSearchColumns`，每次写入 POI 时计算）：中文用 pinyin-pro（MIT，最近发布 2026-10，纯 JS，Android 和 iOS 通用）生成全拼（`ü` 写作 `v`）和首字母；日文假名统一为平假名，罗马字用 `packages/core` 里自写的假名对照表生成（`toukyou` 和 `tokyo` 两种拼写都存）；所有文字都做 Unicode NFKC、小写和拉丁变音符号折叠（`Shibakōen` 存为 `shibakoen`） | 没有采用 wanakana：最近一次发布是 2023-11-20，不满足第 8 节第 4 条（6 个月内有发布）；它也不读汉字，自写对照表没有损失任何能力。查询时先用 FTS5 前缀匹配加 `LIKE`（子串、按顺序匹配字符）取候选，再由 `scorePoiMatch` 打分，档次依次为：名称相同、名称开头、名称包含、拼音首字母 / 全拼 / 假名 / 罗马字开头、它们的包含、按顺序匹配字符；同一档内按距离排序。「nnh → 牛奶海」这类搜索只在本机已缓存的 POI 和自定义地点中生效（见第 3.4 节） |
| 地点名称 | 多语言名称字段（例如 `en`、`ja`、`zh-Hans`），按界面语言选择显示 | OpenStreetMap 的 `name:*` 标签提供多语言名称 |
| 主键 | UUIDv7，`packages/core` 自写（约 60 行，同一毫秒内用 12 位计数器保证单调递增）；随机数在 Workers 和 Node 中用 `crypto.getRandomValues`，在 App 中由 `expo-crypto` 注入 | 离线生成、按时间排序，便于同步。没有采用 npm 的 `uuidv7`：它最近一次发布是 2026-03-22，不满足第 8 节第 4 条（6 个月内有发布） |
| 用户修正 | `photo_records` 的 `corrected_*` 列（坐标、朝向、地点名称）与从原图读到的 EXIF 列分开存放，扫描从不改写前者；显示和筛选用「修正优先，否则原图」的值（`packages/db` 的 `effective*`，坐标成对生效）。`heading_reviewed` 记录用户是否在补充流程中明确确认过朝向（包括「未知」） | 修正只写入索引，不改写原图 |
| 数据源与扫描记录 | `sources` 保存文件夹的持久授权句柄（`grant_ref`，Android 上是 SAF 树 URI；它是文件夹来源的身份，照片的身份仍是 `sourceKind` + `sourceId`）、显示路径、访问状态（`ok`/`revoked`）；`scan_runs` 保存每次扫描的新增、源文件删除、元数据变化数量；`app_settings` 是键值表（自动扫描开关、是否完成首次引导） | 访问失效只改状态：来源标为 `revoked`，其照片标为 `noAccess`，索引保留 |
| 同步准备 | 每张表都有 `updated_at`、`deleted_at`（软删除）和 `owner_id` | M3 的同步按第 7.3 节：自写增量同步，推送按 `updated_at`，拉取按服务端 `server_seq` 游标，同一行以 `updated_at` 较晚者为准（`lwwWinner`），删除用软删除标记传播。M3 只同步照片和隐私区域 |
| Cloud 数据（M3） | `photo_records` 增加副本状态 `replica_state`（`none`/`pendingUpload`/`uploaded`/`pendingDelete`/`failed`）、`replica_quality`、`replica_bytes`、`replica_error`、`replica_attempts`，以及公开确认页的选择 `public_location`/`public_heading`/`public_time`/`public_device`/`public_size`/`published_at`（从未公开则为空）；新表 `privacy_zones`（`name`、`kind`、`lat`、`lng`、`radius_m` 加同步列）；`app_settings` 增加 Cloud 开关和同步游标。迁移 `0004_m3_cloud` | `storage_state` 是用户想要的状态，`replica_state` 是云端副本的实际状态；改 `storage_state` 只能通过 `applyStorageChange`（第 7.3 节）。详细规则、索引和设置键见第 7.3 节 |
| 游记数据（M4） | `blogs`：`trip_id`（必填）、`title`、`cover_photo_id`、`trip_summary`（JSON：起止时间、距离、起终点名称）、`doc`（JSON 文本，`packages/blog-schema` 的 `BlogDoc`）、`generated_at`、`storage_state`、公开选项 `public_*` 和 `published_at`（与照片同一套）、`cloud_synced_at`（服务器收到过这篇游记）和同步列。迁移 `0005_m4_blogs`，查询在 `packages/db` 的 `blogs.ts` | 游记行本身就是 Cloud 副本，没有 `replica_state`；`cloud_synced_at` 让「设回仅本地」的游记再推送一次，服务器据此删除副本。一个旅程可以有多篇游记。详细规则见第 7.4 节 |
| 收到的共享（M5） | `received_photos`：`session_id` 加 `item_id`（唯一）、`sender_name`、`received_at`、`file_path`（相对文档目录）、尺寸、字节、MIME、拍摄时间、`lat`/`lng`/`heading_deg`（发送方没发则为空）、`saved_to_library_at`；设置 `p2pNickname`。迁移 `0006_m5_received_photos`，查询在 `packages/db` 的 `received-photos.ts` | 收到的副本不是 `photo_records` 行：不进索引，不能进 Cloud、公开或再转发；只存本机，没有同步列，硬删除。新表不影响上面扫描写入的绑定值数量（见第 7.5 节） |
| 旅程数据（M2） | `trips`：状态 `created → active → ended`（`ended → active` 即「继续旅行」）、创建选项 `auto_add_photos`/`auto_poi`/`record_track`、`default_visibility`、`planned_places`（JSON）。`trip_suggestions` 只保存用户已处理的「从相册识别」建议（`dismissed`/`accepted`，主键是由建议的时间范围和地点生成的确定性键）。`events` 增加 `order_index`、`day`（从 1 开始，按行程起点的当地日历天计算）、`manual`（用户改过的事件，重新生成时保留）；事件是派生数据，重新生成时先清掉 `photo_records.event_id` 和 `notes.event_id` | 一张照片或一条记录最多属于一个主题（见下一行） |
| 主题归属 | `photo_records` 和 `notes` 各有 `trip_id`、`trip_source`（`auto`/`manual`，`trip_id` 为空时也为空）、`excluded_trip_id`。移出主题：`trip_id` 置空，把原主题记入 `excluded_trip_id`；自动归入只处理 `trip_id IS NULL` 且 `excluded_trip_id` 为空或不是该主题的记录；手动加入会清除对该主题的排除，也可以从别的主题拿走 | 决定：一条记录只属于一个主题。两个主题覆盖同一天时，路线和事件的归属会有歧义；以后确实需要共享时再加关联表。这是 M2 的待定问题之一 |
| 行程轨迹 | `track_points`：`(trip_id, t)` 为主键（同时是路线查询用的索引，重复送达的点用 `onConflictDoNothing` 去重），`lat`、`lng`、`accuracy`、`altitude`、`speed`。只存本机，没有同步列 | M3 决定：轨迹和自定义地点仍只存本机，不同步，也不公开 |
| 随手记与打卡（M2） | `notes` 增加：`transcript`（可编辑）、`transcript_lang`、`duration_ms`、`media_thumb_ref`（媒体路径相对于 App 文档目录，不存 `file://` URI）；打卡 `check_in`、`on_site`（实地标记，判定标准由打卡功能决定，结果存这里）、`check_in_distance_m`；定位 `lat`/`lng`、`location_source`（`device`/`photo`/`manual`）、`location_accuracy_m`；`poi_id`、`poi_source`（`auto`/`manual`）、`poi_match_pending`（离线保存，联网后补全匹配，有部分索引）；`storage_state`（新建时取主题的 `default_visibility`，可单独修改）；`event_id`。`note_photos(note_id, photo_record_id, position)` 保存图文随手记的照片 | 照片的 POI 是 `photo_records.poi_id` 加 `poi_source`，只写索引，不改原图 |
| POI 缓存与搜索列 | `pois` 增加 `subtitle`、`cached_at`、`last_used_at`，以及预先计算的搜索列：`search_text`（NFKC + 小写）、`search_pinyin`、`search_initials`、`search_kana`（统一为平假名）、`search_romaji`，默认空串，由写入 POI 的代码用 pinyin-pro 和自写的假名对照表计算（见「全文与模糊搜索」一行）。`pois_fts` 是 FTS5 表（`poi_id` 加这五列，`unicode61` 分词并去除变音符，前缀索引），由 `pois` 上的三个触发器保持同步；drizzle 不能表达 FTS5，所以由自定义迁移 `0003_m2_pois_fts` 创建（`drizzle-kit generate --custom`），之后用 drizzle-kit 生成迁移时不会触碰它。没有采用外部内容表：`pois` 的主键是文本，隐含的 rowid 在 VACUUM 后可能变化 | FTS5 只做前缀匹配（`nnh*`、`niunai*`、`toukyou*`）；「洛场 → 洛绒牛场」这种按顺序匹配字符在候选结果上用 JS 打分，不在 SQL 里做 |
| 迁移打包 | drizzle-kit 生成迁移（`driver: 'expo'`），App 启动时用 `useMigrations` 执行；Metro 通过 babel-plugin-inline-import 把 `.sql` 内联为字符串 | babel-plugin-inline-import 是 Drizzle 官方 Expo 文档指定的构建期插件，MIT，最近发布 2026-09 |
| 写入方式 | 只有 JS 层写数据库；原生扫描模块分批返回结果（每批约 500 条），JS 在事务中写入 | 只有一个写入者。每条 INSERT 最多 40 行（每行 20 个绑定值），避免旧版 SQLite 每条语句 999 个变量的上限；新增列时要重新核对这个数（M2 新增的列都可空或有默认值，扫描写入不绑定它们，仍是 20 个；M3 新增的 `replica_state` 和 `replica_attempts` 是带默认值的 NOT NULL 列，drizzle 会为它们绑定参数，所以现在每行 22 个，40 行是 880 个加冲突子句里的 2 个，仍低于 999，测试里按这个数核对） |

### 3.3 照片、媒体与设备能力

| 领域 | 选型 | 说明 |
|---|---|---|
| 相册只读索引 | **自写模块 `media-index`**。Android 用 MediaStore、`ContentResolver.loadThumbnail`、`androidx.exifinterface`；iOS 以后用 PhotoKit 和 ImageIO | 没有成熟组件能高效地批量读取 GPS 和 GPSImgDirection。只依赖 AOSP |
| 相册授权 | 在 `media-index` 中处理 | 归一化为 `full`、`limited`、`denied`、`notDetermined`；Android 14+ 的部分授权对应 `limited` |
| 本地文件夹 | 自写模块（同属 `media-index`）。Android 用 SAF：`ACTION_OPEN_DOCUMENT_TREE` 选目录，`takePersistableUriPermission` 只申请读权限并跨重启保留；用 `DocumentsContract` 遍历目录，用 ExifInterface 从文档流读取 EXIF（SAF 不对 GPS 做脱敏）；iOS 以后用 security-scoped bookmark | 文件夹照片的 `sourceId` 是 `<provider authority>/<document id>`，不是 URI；每次全量遍历，用 `size:lastModified` 指纹跳过未变化文件的 EXIF 读取 |
| 拍照与扫码 | expo-camera 58.0.13 | 同时负责扫描 P2P 二维码（`CameraView` 的 `onBarcodeScanned`，Android 上是随包的 ML Kit，不依赖 Google Play 服务；不用依赖 Play 服务的 `launchScanner`）。M2 用它拍视频（`platform/video/`：`VideoCaptureView`，全屏拍摄界面在 `features/notes`），需要相机和麦克风权限，权限在进入拍摄界面时才询问 |
| 选择照片和视频 | expo-image-picker 58.0.10 | 用于随手记的图文和视频（`platform/media-picker/`）。Android 用系统照片选择器，不需要存储权限；返回的 `assetId` 是 MediaStore 的 `_ID`，用来对上索引中的照片 |
| 录音 | expo-audio 58.0.10 | `platform/audio/`。录音不用 `AudioRecorder`：Android 的 MediaRecorder 不能输出 PCM，而 whisper.cpp 只读 PCM WAV。改用 expo-audio 的 `AudioStream`（`AudioRecord` 采集 16 kHz 单声道 16 位 PCM）并把它写成 WAV：同一路采样也给出电平条和时长。继续录音是向同一个 WAV 文件追加。播放用 `useAudioPlayer` |
| 视频 | expo-video 58.0.12（播放和取帧）；拍摄用 expo-camera | `platform/video/`。`VideoPlayer.generateThumbnailsAsync` 返回内存中的图片引用，不是文件 |
| 视频缩略图落盘 | expo-image-manipulator 58.0.15 | 不在原先的选型里：把 expo-video 的缩略图引用写成 JPEG 文件，存入 `notes.media_thumb_ref`。Expo 官方，MIT，随 SDK 发布，Android 和 iOS 通用。取舍：不引入它，缩略图就只能在显示时现取，事件卡片等列表不能用文件 |
| 应用文件 | expo-file-system 58.0.12 | 不在原先的选型里：媒体放进文档目录（`platform/media-files/`，路径相对于文档目录），模型下载带进度，读取 `/proc/self/status`。Expo 官方，MIT |
| 语音转写 | whisper.rn 0.7.4（在本机运行 whisper.cpp），多语言模型按需从 R2 下载 | 不依赖云服务，离线可用；以后也直接支持 iOS。见下面「语音转写」 |
| 二维码显示 | 自写编码器（`packages/core/src/qr.ts`）加 react-native-svg 绘制（`src/ui/QrCode.tsx`） | 没有采用 react-native-qrcode-svg：它依赖已停止维护的 `text-encoding` 和一年没有更新的 `qrcode`，不满足第 8 节第 4 条，需求也不需要它（理由和验证见第 7.5 节）。编码器只做字节模式、版本 1 到 20、纠错 L/M/Q |

**随手记与打卡（M2，issue #21）的决定。**

- *图文*：「刚拍的」是索引中最近 6 小时拍摄的照片（`recentPhotosQuery`，随索引实时更新）。切到图文页时做一次增量扫描，让刚拍的照片进入索引。从相册选择的照片用 `assetId` 对上索引（`photoByMediaStoreIdQuery`）；还不在索引里就先扫描一次再对一次；仍然不在的（不在已授权的部分、或不是相册里的照片）不附上，并告诉用户有几张——随手记通过 `note_photos` 链接 `photo_records`，没有索引记录就没有可链接的对象。每条最多 9 张（数据库允许 20）。
- *视频*：拍摄和选择的文件都移入文档目录 `notes/<noteId>/video-<时间戳>.mp4`，缩略图 `thumb-<时间戳>.jpg`；`media_ref`、`media_thumb_ref` 是相对路径，`duration_ms` 取自播放器。拍摄上限 5 分钟。放弃或取消时整个 `notes/<noteId>/` 一并删除。
- *语音*：16 kHz 单声道 16 位 PCM WAV（约 1.9 MB/分钟），上限 10 分钟。转写文字存 `notes.transcript`，可编辑，语言存 `transcript_lang`；录音保留。
- *实地判定*（`packages/core` 的 `decideOnSite`、`evaluateCheckIn`）：位置在 POI 点 100 m 以内；设备定位在保存时不超过 2 分钟、精度半径不超过 100 m、不是模拟定位（`mocked`）；照片 GPS 只认原图 EXIF（不认用户修正的位置），拍摄时间在保存前 30 分钟以内。设备定位优先，不满足再看照片。结果存在 `check_in`、`on_site`、`check_in_distance_m`，位置存在 `lat`/`lng`/`location_source`/`location_accuracy_m`。保存打卡时定位超过 90 秒会重新定位。模拟定位的位置不会存入随手记。事后更换地点时，只有来源是设备定位的打卡会重新判定，照片来源的不再带「实地」。这只是弱防作弊：EXIF 可以改，`mocked` 只是系统标志；公开打卡的校验留到 M3 在 Worker 里做。
- *离线*：保存从不等待网络。有位置、没有地点、没有得到确定答案（`matchPoi` 的 `remote` 不是 `ok` 且没有高置信度匹配）时保存 `poi_match_pending`；App 启动、回到前台、前台每 5 分钟由 `pending-poi.ts` 补全匹配（查询用部分索引 `notes_poi_pending`）。没有网络状态库，所以用定时重试。
- *旅程*：新记录取 `useActiveTrip()`（`trip_source = 'auto'`）；从旅程页打开则是手动。表单里的 ✕ 把旅程记入 `excluded_trip_id`。已保存记录的加入和移出走 `features/trips/membership` 的 `addNotesToTrip`/`removeNotesFromTrip`，创建和修改后调用 `refreshTripEvents`。`storage_state` 取旅程的 `default_visibility`，在 M2 只显示。

**语音转写（whisper.rn，issue #5 的 S4 工具）。** `platform/transcriber/` 提供 `ensureModel`/`transcribe`，模型清单在 `packages/core` 的 `whisper-models.ts`（tiny、base、small，各有完整和 q5_1 量化两种，文件名同 Hugging Face 上的 `ggerganov/whisper.cpp`）。下载地址是 `AppConfig.modelBaseUrl`（构建变量 `EXPO_PUBLIC_MODEL_BASE_URL`），R2 桶里放同名的 `ggml-<模型>.bin`；没有配置时转写报「未配置」，不会失败；S4 页可以临时填一个地址。下载先写 `.part` 文件，校验大小后改名，所以中断不会留下半个模型。模型加载后 60 秒无使用就释放。转写要求 WAV 16 位 PCM（whisper.rn 不解码 mp3、m4a）。简体中文时给 whisper 一句简体中文的提示词，避免输出繁体（尚未在真机验证）。默认模型 `base` 只是占位，S4 在真机上跑过之后再定。内存峰值读 `/proc/self/status` 的 `VmRSS`/`VmHWM`，是否能读到要在真机上确认，读不到时用 `adb shell dumpsys meminfo`。
whisper.rn 没有 config plugin，也不需要：它由 autolinking 接入，CMake 编译 whisper.cpp（`expo prebuild` 已确认会链接它）。它依赖的 `safe-buffer` 要 `require('buffer')`，React Native 没有这个模块，而 npm 的 `buffer` 自 2023 年起没有发布（不满足第 8 节第 4 条），所以 `metro.config.js` 把 `buffer` 指向 `platform/transcriber/buffer-shim.js`（只含 safe-buffer 要找的几个静态方法；whisper.rn 只在 `transcribeData` 里用 Buffer，App 不调用它）。whisper.rn 的 `exports` 没有 `.`，TypeScript 会去检查它的 `.ts` 源码，所以适配器自己声明用到的那一小部分类型，用 `require('whisper.rn/index')` 加载。

Android 读取照片的要求：

- 要读到未脱敏的 GPS，必须申请 `ACCESS_MEDIA_LOCATION`，并对每个 URI 调用 `MediaStore.setRequireOriginal()`，再用 ExifInterface 读取。
- 增量扫描用 `MediaStore.getGeneration()` 和 `GENERATION_MODIFIED` 列，二者需要 API 30。`scanCursor` 保存每个存储卷的 generation，在扫描开始前读取，因此扫描期间发生的改动会在下一次增量扫描中出现。游标扫描返回新增和有变化的照片，JS 对照索引区分「新增」和「元数据变化」（`packages/core` 的 `classifyBatch`）。MediaStore 不报告删除：每次扫描结束后，JS 用原生的 `listIds()`（只返回 id，不读 EXIF）取当前可见的全部 id，与索引比对（`diffPresence`），把消失的记录标为 `missing`，重新出现的标回 `available`，记录从不删除。`listIds()` 在扫描之后读取，避免把扫描期间新增的照片当成已删除；它返回空而索引非空时视为读取异常，不标记。授权级别改变（例如部分授权时重新选择照片）后，游标扫描看不到新变得可见的照片，要做一次全量扫描。
- API 30–32 没有 `READ_MEDIA_*`，使用 `READ_EXTERNAL_STORAGE`（Manifest 中限定 `maxSdkVersion=32`）。EXIF 中的 GPS 恰为 (0, 0) 时按无定位处理。
- 需要申请 `READ_MEDIA_IMAGES` 和 `READ_MEDIA_VIDEO`。以后上架 Google Play 时，要提交 Photo and Video Permissions 声明；前期用内部分发安装包，不涉及这项声明。

### 3.4 地图与地点

地图分两层。功能层只用一个领域级组件 `PhotoMap`，它的属性是业务数据：照片点、事件点、路线、选中项、相机位置和视野回调。`PhotoMap` 目前只有一个 MapLibre 实现，功能层不能接触图层、样式或 SDK 对象。这样以后换地图服务（例如进入中国大陆时换高德）只需要再写一个实现。

| 领域 | 选型 | 说明 |
|---|---|---|
| 地图 SDK | @maplibre/maplibre-react-native v11 | v11 只支持 New Architecture，要求 RN ≥ 0.80 |
| 底图 | OpenFreeMap 公共实例的矢量瓦片（OpenStreetMap 数据，例如 `liberty` 样式） | 免费，不需要 key，可以商用；但服务是「按现状提供」，没有可用性承诺。地图上必须显示 OpenStreetMap 署名 |
| 底图备选 | 用 Protomaps 把 OpenStreetMap 底图打包成 PMTiles，放在 R2 上，由 Worker 提供瓦片 | OpenFreeMap 不稳定或用量变大时切换；只需要修改样式 JSON 的地址 |
| 照片点渲染 | GeoJSON source + MapLibre 原生 cluster + symbol layer | 聚合点是原生 symbol（深色胶囊图标，宽度随位数分四档，数字由 text 图层画），2 万个点的基准数据完全走原生图层。M1 实现的例外：MapLibre 不能把图片裁成圆形，所以视野内未聚合的照片（上限 80 张，取视野稳定后对 `photo-dots` 图层的 `queryRenderedFeatures` 结果）额外画成 `Marker` 视图叠在圆点上，圆形缩略图用 `borderRadius` 裁剪；其余照片和读不到缩略图的照片保持灰色圆点。缩略图尺寸 96 px，经 `src/platform/thumbnails.ts` 缓存 |
| 朝向扇形 | symbol 图标 + `icon-rotate` + `icon-rotation-alignment: map` | 橙色扇形，顶点在照片位置，指向拍摄方向；方向未知的点用虚线圈图标。图标 PNG（@2x）由 `apps/mobile/assets/map/generate-icons.py` 生成 |
| 署名 | `PhotoMap` 自己在地图左下角画一条始终可见的署名（© OpenStreetMap contributors · OpenFreeMap © OpenMapTiles · MapLibre），并随底部面板高度上移；MapLibre 自带的署名按钮关闭 | ODbL 要求署名显示在地图上；原生按钮会被底部面板盖住 |
| 路线与轨迹 | line layer，按天分段并高亮 | — |
| 按朝向统计、隐私区域命中、事件聚类 | 纯 TypeScript，放在 `packages/core` | 与平台无关，Worker 中可以复用 |
| POI 接口 | 定义 `PoiProvider` 接口：附近列表、搜索。实现为 App → 自己的 Worker → Photon（komoot 的公共实例，基于 OpenStreetMap）。Worker 提供 `GET /poi/nearby?lat&lng&radius&lang` 和 `GET /poi/search?q&lat?&lng?&lang`（`lang` 为 `en`、`zh-Hans`、`ja`），返回 `{results: PoiResult[]}`，`providerId` 形如 `node/123`、`way/456`、`relation/789` | App 不直接调用第三方服务。Photon 公共实例只支持 `default`（当地语言）、`en`、`de`、`fr`（实测 `zh`、`ja` 会被拒绝），所以 Worker 每次同时请求 `default` 和 `en`，按 OSM 对象合并名称：日本的地点得到 `{ja, en}`，四川的得到 `{zh-Hans, en}`，无法判断语言的拉丁文字名称归为 `und`；藏文和蒙古文字的词被去掉。KV 缓存：附近结果按约 550 m 的网格和半径档（250、500、1000、2000、5000 m）缓存 7 天，返回时再按真实位置计算距离并过滤；搜索按归一化后的查询和 0.1° 的偏置网格缓存 1 天；Photon 出错时返回 502，不缓存。KV 未命中、真的问了 Photon 时，Worker 还把结果 upsert 进 D1 的 `places` 缓存（第 7.4 节，批量、尽力而为，失败只记日志；命中 KV 不写库）。对 Photon 的请求走每个 isolate 约 1 次/秒的令牌桶（突发 2 次，需要等待超过 4 秒就返回 429），并带符合其使用政策的 User-Agent。附近列表只保留旅游、历史、自然、水域、休闲、人造设施、便利设施、地名、铁路、机场几类，去掉道路、边界和街道设施。App 端 `poiProvider`（`platform/poi-provider/adapter.ts`）只在 `appConfig.features.remotePoi` 为真时请求，出错时抛出，由 `features/poi` 捕获并退回本机缓存 |
| POI 搜索的限制 | 远程搜索按名称匹配，不支持拼音首字母；拼音首字母和按顺序匹配字符只在本机缓存的 POI 和自定义地点中生效。选择地点页把在线结果先写入 `pois`（带搜索列），再和本机结果一起打分排序；打分没有命中的在线结果（Photon 的容错匹配）排在后面 | 产品功能说明中的「nnh → 牛奶海」在前期只对去过或附近的地点有效 |
| 离线 POI | 本机缓存附近和用过的 POI，以及用户自定义地点 | 离线时随手记照常保存，联网后补全匹配 |
| 自动关联 | `features/poi` 的 `matchPoi(lat, lng, accuracy?)` 返回 `{poi, distanceM, confidence, candidates, remote}`。`auto`：最近的地点在 60 m 内，定位精度 100 m 以内（或未知），并且比第二近的至少近 30 m、距离不超过它的一半；`suggest`：最近的地点在 300 m（或定位精度，取大者）内但不满足 `auto`，由用户决定；`none`：范围内没有地点。阈值在 `packages/core` 的 `poi-match.ts`。同名且相距 100 m 内的地点（OSM 的点和面）只算一个。先查本机缓存，再查 Worker 并写入缓存；离线时 `remote` 为 `failed` 或 `off`，调用方可以设 `poiMatchPending` 联网后再调 | `matchPoi` 不写入任何记录，调用方自己写 `poiId` 和 `poiSource`（`auto` 或用户选择的 `manual`）并调用 `markUsed` |

### 3.5 定位与旅行模式

| 领域 | 选型 | 说明 |
|---|---|---|
| 前台定位 | expo-location 58（只用 `expo-location/next`，MIT，Expo 官方维护，Android 和 iOS 通用）。`src/platform/location/` 的 `LocationProvider` 包装它：一次定位、权限、定位开关；config plugin 明确关闭后台定位和前台服务权限（`track-recorder` 自带前台服务），App 只声明 `ACCESS_FINE_LOCATION` 和 `ACCESS_COARSE_LOCATION` | 自动识别 POI、实地打卡判定。经典 API（默认导出）只走 Google 的 fused 客户端，在没有 Google 服务的手机上取不到位置；`next` API 的默认提供者是「Google Play 服务 → Android 框架 `LocationManager`」的回退链（源码：`FallbackLocationProvider`，`GmsLocationProvider` 先检查 `isGooglePlayServicesAvailable`）。Google 的库仍然被编译进 APK，但运行时不是必需的；`AppConfig.features.locationFrameworkOnly` 可以强制只用框架提供者。真机上是否可用仍要在 S7 中验证；不通过时由 `track-recorder` 模块提供单次定位 |
| 行程轨迹 | **自写模块 `track-recorder`**。Android 用前台服务（`foregroundServiceType="location"`），旅行模式期间常驻通知（标题和文字由 JS 传入）；定位来源为系统 `LocationManager`：API 31 及以上且设备有 `FUSED_PROVIDER` 时只监听它，否则监听 GPS，再否则监听网络；提供者连续 2 分钟没有回调就升级为监听全部可用提供者。默认每 10 秒、10 米记一个点（可配置），静止时每 5 分钟仍记一个点，精度差于 150 米的点被丢弃（5 分钟内没有其他点时例外）。清单声明 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_LOCATION`、`POST_NOTIFICATIONS`，不声明 `ACCESS_BACKGROUND_LOCATION` | 不依赖 Google Play 服务，同一个 APK 在所有 Android 手机上行为一致。前台服务由用户在 App 内开启，只需要前台定位权限；Android 13 及以上先请求通知权限，被拒绝时仍然记录，只是通知不显示，App 给出提示。**数据流**：数据库只由 JS 写入。服务把每个点先追加到应用私有目录的文本文件（`files/track-recorder/points.log`），再作为 `onPoints` 事件发给 JS；JS 写入 `track_points`（按 (trip, t) 插入或忽略）后调用 `acknowledgePoints` 才会从文件中删除，所以 JS 或进程在中途死掉只会导致重复投递，不会丢点；App 启动和回到前台时 `drainPoints()` 取回未确认的点。**存活**：`START_STICKY`，系统杀掉进程后会用空 intent 重启服务，服务从 SharedPreferences 恢复会话；Android 12 及以上从后台启动前台服务、位置类型的前台服务在后台启动都受限，重启可能被系统拒绝（未在真机上验证），这时服务停止，状态保持「用户要求记录」，`getStatus()` 报告 `interrupted`，App 下次打开时提示并可一键续录（计数延续）。划掉最近任务不会停止服务；部分厂商的系统会把划掉当成强制停止，这类手机在 S5 中验证。不使用唤醒锁，GPS 回调会唤醒 CPU |
| 国产手机保活 | 在旅行模式开启流程中引导用户关闭电池优化，并按品牌给出设置说明。`getBatteryOptimization()` 读取 `isIgnoringBatteryOptimizations` 和 `Build.MANUFACTURER`；`openBatteryOptimizationSettings()` 打开 `ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS`（应用列表，失败时退回应用详情页）。说明页 `routes.batteryGuide`（`/track/battery-guide`）按品牌给出步骤：小米/红米/POCO、华为/荣耀、OPPO/realme、vivo/iQOO、三星、一加、原生 Android，品牌从 `Build.MANUFACTURER` 预选 | 国内品牌的后台限制比原生 Android 严格。不用 `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`：它需要 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 权限，Google Play 只允许后台运行是核心功能的应用使用，路线记录属于边界情况，列表方式不需要权限也不需要审核，代价是用户要自己在列表里找到 App，说明页就是为此准备的 |
| S5 测量工具 | 「我的」→ S5 页面（`/me/s5`）：不关联旅程，用 `s5-benchmark-` 开头的临时 ID 记录一次测试，显示持续时间、点数、超过阈值的中断、系统重启服务的次数、电量起止和每小时耗电，可以把结果导出为文字。电量由 `track-recorder` 直接读取 `ACTION_BATTERY_CHANGED`，不引入 expo-battery | 点只在测试页统计，不写入 `track_points`。S5 的结论（8 小时是否被杀、耗电率、国产手机的表现）由人在真机上跑完后记入第 9 节 |

### 3.6 游记编辑器

| 领域 | 选型 | 说明 |
|---|---|---|
| 编辑器 | TipTap v3（3.32.0），通过 Expo DOM components（`'use dom'`）运行在 WebView 中 | TipTap 和 ProseMirror 很成熟。POI 卡片、路线图和随手记都做成 TipTap 自定义节点。DOM 组件由 Expo 自带的 `@expo/dom-webview` 承载（默认），不需要 `react-native-webview`、`react-native-web` 和 `@expo/metro-runtime`，见下面「S3 地基阶段的验证」 |
| 编辑器内的地图 | 路线图节点渲染为静态图片 | WebView 中不加载地图脚本。Web 和编辑器共用 `blog-schema` 的 `renderRouteSvg`（站点连线，无底图） |
| Schema 共享 | 自定义节点和 Schema 放在 `packages/blog-schema` | App 编辑和 Web 页面渲染共用同一套定义；节点规格在 `@hereandthen/blog-schema/tiptap`，纯 TS 部分（校验、合并、公开版本、HTML 渲染）在主入口，Web Worker 不加载 TipTap。模型和规则见第 7.4 节 |
| 备选 | @10play/tentap-editor | 它也基于 TipTap，但仍是 0.x 版本，只在 S3 不通过时评估 |

**M4 新增依赖（第 8 节核对）。** 都在 2026-10-29 核对过。

| 依赖 | 位置 | 版本 | 用途与核对 |
|---|---|---|---|
| @tiptap/core、@tiptap/pm、@tiptap/react、@tiptap/starter-kit | `apps/mobile`（`blog-schema` 依赖 core、pm、starter-kit） | 3.32.0（固定，四个包版本必须相同；3.32.1 刚在 2026-10-28 发布，不满足「发布满两周」的惯例，用 3.32.0） | 游记编辑器。MIT；2026-10 仍在发布；纯 JS，运行在 WebView 里，Android 和 iOS 通用，没有原生代码，不依赖 Google 服务；没有现有依赖能做富文本编辑。`blog-schema` 用 core 和 starter-kit 定义节点和 Schema，不用 StarterKit 的编辑行为（历史、光标、尾随节点等由编辑器自己加） |
| react-dom | `apps/mobile` | 19.3.0（与 react 同版本） | `@tiptap/react` 的必需 peer，只在 DOM 组件的 WebView 里运行。MIT |
| @expo/dom-webview | `apps/mobile` | ~58.0.2 | Expo DOM components 在原生端的 WebView。Expo 官方，MIT，2026-10-15 发布，随 SDK 58（expo 本来就依赖它，这里写成直接依赖，保证 autolinking 找得到），Android 和 iOS 通用，新架构可用，使用系统 WebView，不依赖 Google Play 服务 |
| 没有采用 react-native-webview | — | — | 它只是 `useExpoDOMWebView: false` 时的备选实现，而且是原生代码；`expo/dom` 的类型引用它，但 `tsc` 在没有它时通过（`skipLibCheck`）。以后确实需要时再按第 8 节登记 |
| 没有采用 react-native-web、@expo/metro-runtime | — | — | DOM 组件的 Web 包只需要 react-dom（`expo export --platform android` 已验证），它们只在 App 要出 Web 版时才需要 |

**S3 地基阶段的验证（不是 S3 本身）。** 做了：在 `apps/mobile` 里放一个临时的 `'use dom'` 组件（`@tiptap/react` 的 `EditorContent` 加 `StarterKit`，`onChange` 作为异步 prop 回调原生端），确认 (1) `pnpm typecheck` 通过，`DOMProps` 类型可用；(2) `expo export --platform android` 成功，DOM 的 Web 包（`www.bundle/`，一个 HTML 加一个约 800 KB 的 JS）包含 ProseMirror；(3) `expo prebuild --platform android --no-install` 成功，`expo-modules-autolinking` 解析到 `@expo/dom-webview`（`expo-dom-webview`）；之后临时文件已删除。**没有做**：真机输入法（中文、日文、英文）、软键盘遮挡、5000 字文档、保存往返 ≤ 200 ms；这些由 #28 的 S3 工具（`/me/s3`）在真机上完成，结果记入第 9 节。DOM 组件的约定：编辑器组件是 `'use dom'` 文件，props 只能是可序列化的值和异步回调；文档以 JSON 字符串往返，原生端用 `validateDoc` 校验后再写库。

### 3.7 P2P 共享

| 领域 | 选型 | 说明 |
|---|---|---|
| 抽象 | 自写模块 `p2p-transfer`，按传输方式分层；App 一侧是 `platform/p2p` 的 `P2PTransport` | 二维码里有协议版本、会话 ID、会话密钥和传输参数；会话码只是集合点。协议、密钥、分块加密、清单、错误码和限制见第 7.5 节，纯规则在 `packages/core/src/p2p-protocol.ts` |
| 主传输方式 | 发起方用 `WifiManager.startLocalOnlyHotspot()` 创建临时热点，二维码中包含热点名称、密码、地址、端口和密钥；接收方用 `WifiNetworkSpecifier` 加入热点（连接只绑在这个网络上），通过 HTTP 拉取文件，内容用会话密钥按 64 KiB 分块做 AES-256-GCM | 不依赖 Google Play 服务；不需要共同的 Wi-Fi，适合户外。iOS 以后可以用 `NEHotspotConfiguration` 加入 Android 发起的热点 |
| 辅助传输方式 | 双方已经在同一 Wi-Fi 时，用 NSD/Bonjour 发现设备，直接通过局域网 HTTP 传输；可以扫码，也可以输入 8 位会话码：临时 ECDH（P-256）加发送方批准加双方显示的验证码，批准后才发会话密钥 | iOS 和 iOS 之间也用这种方式 |
| HTTP | 原生模块用 `java.net` 的 socket 自写 HTTP/1.1 服务端和客户端，不引入 NanoHTTPD 或 OkHttp | Android 默认禁止明文 HTTP，不想为此打开全局的 `usesCleartextTraffic`；协议只有几个接口 |
| 不采用 | Google Nearby Connections | 依赖 Google Play 服务；与 iOS 的互通能力也没有验证 |

### 3.8 后端（Cloudflare）

Cloud 功能不在 Android 首版的本地模式范围内（M3 开始）。下面的选型用于约束现在的数据模型，并作为 Cloud 阶段的起点。

| 领域 | 选型 | 说明 |
|---|---|---|
| API 服务 | Cloudflare Workers + Hono（TypeScript） | 复用 `packages/core`；用 Wrangler 部署，分 `dev` 和 `prod` 两个环境。M2 的路由是 `/health` 和 POI 代理 `/poi/nearby`、`/poi/search`（见第 3.4 节） |
| 套餐 | Workers Paid（每月 5 美元） | 解除免费套餐的 CPU 时间和 D1 容量限制，并可以使用 Queues |
| 数据库 | D1 + Drizzle ORM | 单库上限 10 GB，小规模使用足够。公开内容按视野查询用经纬度范围索引（必要时加 geohash 列），不依赖空间扩展。M3 的表在 `apps/api/src/db/schema.ts`，迁移由 drizzle-kit 生成到 `apps/api/migrations`（`pnpm --filter @hereandthen/api generate`），用 `wrangler d1 migrations apply DB --env <dev|prod> --remote` 应用；表见第 7.3 节 |
| 照片副本 | R2：绑定 `PHOTOS`，对象键 `<用户 id>/<照片 id>`；桶名 `hereandthen-photos-dev`、`hereandthen-photos-prod` | App 通过 Worker 签发的预签名 URL 直接上传到 R2（预签名需要 S3 API 凭据，见第 7.3 节的密钥）。桶不对外开放：只有 Worker 读取 |
| 公开图片 | 通过 Worker 读取 R2，用 Cloudflare Images（绑定 `IMAGES`）转换输出：长边 2048px（或副本是原图时的原图），输出 WebP 以去除全部元数据（绑定没有 `metadata` 选项，见第 7.3 节） | 公开图片只能经过这个 Worker 输出，不能直接暴露 R2 地址。免费额度为每月 5000 次不同的转换 |
| 公开规则执行 | 位置模糊、时间精度、隐私区域排除都**在 Worker 中执行** | 不能只依赖客户端 |
| 认证 | Better Auth 1.7.14（运行在 Workers 上，数据存 D1，经 drizzle 适配器 `drizzleAdapter(db, { provider: 'sqlite' })` 和 `drizzle-orm/d1`）：`emailOTP` 插件做邮箱验证码登录，`bearer` 插件让 App 用 `Authorization: Bearer` 带会话；用邀请码限制注册 | 前期只开放给朋友。邮件发送用 Resend。M3 不提供 Google 登录（部分用户没有 Google 服务）。`user.name` 就是公开地图上的拍摄者名。Better Auth 的四张表在 D1 里的写法由 `apps/api/test/auth-schema.test.ts` 核对（对照 `getAuthTables` 并真实走一遍验证码登录），升级 Better Auth 时该测试会先失败 |
| 后台任务 | Cloudflare Queues | 需要异步处理时再启用，例如批量公开、导出 |
| D1 绑定 | `DB`，`dev` 和 `prod` 各一个（`hereandthen-dev`、`hereandthen-prod`） | `wrangler.jsonc` 里的 D1、R2 绑定和 KV 一样不写 id，由 Wrangler 在首次部署时自动创建（已核对：已安装的 Wrangler 的配置 schema 里 D1 只要求 `binding`，R2 只要求 `binding`，并带自动创建流程），真实资源 ID 不进入 git。首次部署后再应用 D1 迁移 |
| 缓存 | Workers KV：绑定 `POI_CACHE`，`dev` 和 `prod` 各一个 | POI 查询结果缓存（附近 7 天，搜索 1 天）。`wrangler.jsonc` 里的绑定不写 id，由 Wrangler 在首次部署时自动创建，真实资源 ID 不进入 git |
| Web 页面 | 独立的 Worker `apps/web`：Hono JSX 服务端渲染，没有客户端框架和客户端脚本；通过服务绑定 `API` 读 API Worker 的公开接口，用 `packages/blog-schema` 的 `renderHtml` 渲染游记 | M4 决定，见第 7.4 节。页面 `/b/:id`（游记）和 `/p/:provider/:providerId`（地点），带 Open Graph 标签；没有引入新依赖（Hono JSX 是 hono 的一部分） |

**M3 新增依赖（第 8 节核对）。** 版本以 `package.json` 为准，都在 2026-10 核对过。

| 依赖 | 位置 | 版本 | 用途与核对 |
|---|---|---|---|
| better-auth | `apps/api`、`apps/mobile` | 1.7.14（固定版本，两端一致） | 服务端的账号与会话，App 端的客户端（`better-auth/react`、`better-auth/client/plugins` 的 `emailOTPClient`）。MIT，2026-10-26 发布；纯 JS，Android 和 iOS 通用；不依赖 Google 服务；没有现有依赖能做邮箱验证码登录和会话管理。已用 `expo export --platform android` 验证客户端能被 Metro 打包并编译成 Hermes 字节码；服务端在 workerd 里跑通了完整的验证码登录（测试 `auth-schema.test.ts`）。限制：社交登录会动态加载 `expo-web-browser`，M3 不提供社交登录，所以不安装它；以后加 Google 登录时再按第 8 节登记 |
| @better-auth/expo | `apps/mobile` | 1.7.14（与 better-auth 同版本） | Better Auth 的 Expo 客户端插件：把会话存进 expo-secure-store，处理前后台和网络状态。MIT，2026-10-26 发布，JS 为主，Android 和 iOS 通用，不依赖 Google 服务。它对 `expo-constants`、`expo-linking`（已有）和 `expo-network`、`expo-secure-store`（下面两行）是可选 peer，我们都装 |
| expo-secure-store | `apps/mobile` | ~58.0.2 | 保存会话令牌（Android Keystore）。Expo 官方，MIT，2026-10-15 发布，随 SDK 58，Android 和 iOS 通用，新架构可用，不依赖 Google Play 服务；没有现有依赖能加密保存凭据 |
| expo-network | `apps/mobile` | ~58.0.4 | `platform/network/`：是否联网、是否 Wi-Fi，用于「仅在 Wi-Fi 下上传」。Expo 官方，MIT，2026-10-21 发布，随 SDK 58，Android 和 iOS 通用，新架构可用，不依赖 Google 服务 |
| drizzle-orm、drizzle-kit | `apps/api` | 与 `packages/db` 相同 | D1 的 schema、迁移和查询（drizzle-kit 生成迁移到 `apps/api/migrations`）。`pnpm-workspace.yaml` 设了 `dedupePeers: true`：better-auth 带入的 kysely 会让 `drizzle-orm` 在不同项目里有不同实例，TypeScript 不接受把 `packages/db` 的数据库传给另一个实例 |

### 3.9 工程、分发与质量

| 领域 | 选型 |
|---|---|
| CI | GitHub Actions：类型检查、lint、Prettier 检查、单元测试（`ci.yml`）；Android 构建单独放在 `android.yml`，只在 App、`packages/`、依赖或该工作流变化时运行，执行 `expo prebuild`，再用一次 Gradle 调用跑 Kotlin 单元测试和 `assembleDebug`，产物为调试 APK（为缩短构建时间只含 `arm64-v8a`）。构建加速：Gradle 构建缓存（`--build-cache`，随 setup-gradle 缓存，PR 也写入）和 ccache（通过 `.github/ci/ccache.init.gradle` 给所有 CMake 编译加 `CMAKE_*_COMPILER_LAUNCHER`，按文件内容命中）；Workers 用 Wrangler 部署（M0 不部署） |
| App 构建与分发 | EAS Build 构建 APK，用 EAS 内部分发链接发给朋友安装；以后再上架 Google Play |
| JS 热更新 | EAS Update |
| 单元测试 | `packages/*` 用 Vitest（`packages/db` 在 Node 内置的 `node:sqlite` 上执行生成的迁移 SQL）；原生模块用 Kotlin 单元测试（JUnit）；Workers 用 Vitest + `@cloudflare/vitest-plugin`（`@cloudflare/vitest-pool-workers` 已被官方弃用并改名为它，API 为 `cloudflareTest` 插件）；Jest + React Native Testing Library 在 App 出现需要测试的界面逻辑时再引入，M0 的 App 没有 JS 单元测试 |
| 端到端测试 | Maestro |
| 代码规范 | ESLint + Prettier；Kotlin 用 ktlint |
| 崩溃监控 | App 用 Sentry（@sentry/react-native）；Workers 用 Cloudflare 自带的日志和可观测性功能 |
| 产品分析 | 前期不接入 |

## 4. 运行成本（前期估算）

Workers Paid 每月 5 美元，D1、R2、KV 和 Queues 在小规模使用时大多处于套餐包含的额度内。R2 按存储量收费，不收出口流量费。Cloudflare Images 的转换免费额度为每月 5000 次。底图（OpenFreeMap）和 POI（Photon 公共实例）免费，但没有可用性承诺。Sentry 和 Resend 用免费套餐。EAS 用免费套餐，构建需要排队。以上是估算，实际费用以各服务的账单为准。

## 5. 平台抽象规则（为 iOS 预留）

目标：开始做 iOS 时，只需要补 `ios/` 下的原生实现和少量适配代码，`src/features/` 和 `packages/` 都不需要修改。

**分层。** 依赖方向固定为：页面（`app/`）→ 功能（`src/features/`）→ 领域（`packages/core`）→ 能力接口（`src/platform/` 中的 TypeScript 接口）→ 适配器（本地 Expo 模块和第三方库的包装）。功能层和领域层不能直接 import 原生模块或第三方 SDK，也不能写 `Platform.OS` 分支。平台分支只允许出现在 `src/platform/` 中。

**能力接口。** 至少包括：`MediaIndex`、`PhotoMap`（组件）、`PoiProvider`、`LocationProvider`、`TrackRecorder`、`P2PTransport`、`AuthProvider`、`AppConfig`。`AppConfig` 集中管理全部网络地址和功能开关，代码中不能硬编码服务地址。

M2 的能力接口已经建好，各占 `src/platform/` 下的一个目录，目录里 `types.ts` 是契约，`adapter.ts` 是实现，`index.ts` 重新导出：

| 能力 | 目录 | 现在的实现 |
|---|---|---|
| `LocationProvider` | `platform/location/` | expo-location（见 3.5） |
| `TrackRecorder` | `platform/track-recorder/` | `track-recorder` 模块的适配器（见 3.5）；没有原生模块时 `isSupported()` 为假 |
| `PoiProvider` | `platform/poi-provider/` | 空实现，由 Worker 代理的客户端替换 `adapter.ts` |
| `Transcriber` | `platform/transcriber/` | whisper.rn（见 3.3） |
| `AuthProvider` | `platform/auth/` | Better Auth 客户端（`emailOTPClient` 加 `expoClient`），会话存 expo-secure-store；无 API 地址时 `isSupported()` 为假；契约和实现细节见第 7.3 节 |
| `NetworkMonitor` | `platform/network/` | expo-network：`getNetworkState()`、`subscribe()`，状态为 `{ connected, wifi }` |
| `P2PTransport` | `platform/p2p/` | `p2p-transfer` 模块的适配器加内存假传输（见 3.7 和 7.5）；没有原生实现时 `isSupported()` 为假；`EXPO_PUBLIC_P2P_FAKE=1` 换成假传输 |
| `QrScanner` | `platform/qr-scanner/` | expo-camera 的 `CameraView`（`barcodeTypes: ['qr']`，Android 上是随包的 ML Kit）加相机权限函数；只给 P2P 加入页用（见 7.5） |
| `AppConfig` | `platform/app-config.ts` | `appConfig`：环境（`EXPO_PUBLIC_APP_ENV`，默认由 `__DEV__` 决定）、`apiBaseUrl`（`EXPO_PUBLIC_API_BASE_URL`；开发环境默认 `http://10.0.2.2:8787`，即模拟器访问本机 `wrangler dev`；正式环境没有默认值，要在 EAS 构建配置里设置，因为 Workers 的域名在 Cloudflare 账号部署之后才存在）、`modelBaseUrl`（`EXPO_PUBLIC_MODEL_BASE_URL`，语音模型在 R2 上的位置，没有默认值）、功能开关 `remotePoi` 和 `cloud`（都在无 API 地址时关闭）、`trackRecording`、`transcription`、`locationFrameworkOnly`、`p2pFake`（`EXPO_PUBLIC_P2P_FAKE`）；`apiUrl(path)` 拼接地址 |

功能层只依赖接口，并在用前调用 `isSupported()`；换实现只改对应的 `adapter.ts`。

**原生模块的约定。** 每个本地模块的 TypeScript API 就是平台契约，定义在 `modules/<name>/src/<Name>.types.ts`。现在只写 `android/` 实现，不写 iOS 空壳。JS 包装层用 `requireOptionalNativeModule` 加载模块，并提供 `isSupported()`；功能层根据它降级，不能因此崩溃。

**平台中立的数据契约。** 存入数据库的字段不能带平台语义：

| 概念 | 中立表示 | Android 现在 | iOS 以后 |
|---|---|---|---|
| 原图引用 | `{ sourceKind, sourceId }`，例如 `mediastore` 加 `volume:id`，`folder` 加 `authority/documentId` | MediaStore 卷名加 `_ID`；不要把 `content://` URI 当作身份，URI 每次运行时生成 | `photokit` 加 `localIdentifier` |
| 原图状态 | `available`、`cloudOnly`、`missing`、`noAccess` | 不会出现 `cloudOnly` | iCloud 中未下载到本机时为 `cloudOnly` |
| 增量扫描游标 | 不透明字符串 `scanCursor` | MediaStore generation | `PHPersistentChangeToken` 的序列化值 |
| 相册授权 | `full`、`limited`、`denied`、`notDetermined` | Android 14+ 部分授权对应 `limited` | iOS limited library 对应 `limited` |
| 时间 | UTC 时间戳加原始时区偏移（OffsetTimeOriginal） | — | — |
| 坐标 | 一律存 WGS-84 | — | — |
| POI | `{ provider, providerId }` 加 WGS-84 坐标和多语言名称 | `provider` 为 `osm` 或 `custom`；`providerId` 例如 `node/123` | 同左 |

**选择第三方库时**，必须同时支持 Android 和 iOS。只支持一个平台的库只能用在适配器里，并且必须登记在第 8 节，写明另一平台的替代方案。

**以后做 iOS 时预计要补的内容**：`media-index` 的 PhotoKit 实现（含 iCloud 下载和 limited library 重新选择）；`track-recorder` 的 Core Location 实现；`p2p-transfer` 的 iOS 实现；Sign in with Apple（如果届时提供第三方登录）；隐私清单 `PrivacyInfo.xcprivacy`；后台定位的 Info.plist 说明文案。

**持续防止退化**：从第一天起，CI 对整个仓库做 TypeScript 类型检查。iOS 实现开始之前，不要求 iOS 能构建。

## 6. Android 配置基线

| 项 | 值 | 原因 |
|---|---|---|
| minSdk | 30（Android 11） | 增量扫描依赖 `MediaStore.getGeneration()`（API 30） |
| compileSdk | 37 | Expo SDK 58 的库要求 compileSdk 37（React Native 0.88 的默认值）；targetSdk 不受影响 |
| targetSdk | 36（Android 16） | 自 2026-08-31 起，Google Play 要求新应用和应用更新的 targetSdk 不低于 36；现在就满足，以后上架时不用再改 |
| Google Play 服务 | 不强依赖 | 核心功能在没有 Google 服务的手机上也要能用 |
| 包名 | `<域名前缀>.hereandthen` | 前缀需要使用团队拥有的域名，待定 |

## 7. 仓库结构

```
here-and-then/
├── apps/
│   ├── mobile/                 # Expo App
│   │   ├── app/                # Expo Router 页面
│   │   ├── src/features/       # map, gallery, trips, notes, poi, track（S5 工具）, blog, account, permissions, publish, share, sources
│   │   ├── src/platform/       # 能力接口与适配器（唯一允许平台分支的地方）
│   │   └── modules/            # 本地 Expo 模块
│   │       ├── media-index/    # 相册与文件夹索引、EXIF、缩略图
│   │       ├── track-recorder/ # 旅行模式轨迹
│   │       └── p2p-transfer/   # P2P 会话与传输
│   ├── api/                    # Workers + Hono（M2 起提供 POI 代理，M3 起提供 Cloud，M4 起提供公开游记和地点）
│   └── web/                    # Web 公开页：游记和地点的服务端渲染 Worker（M4）
├── packages/
│   ├── core/                   # 纯 TS：领域模型、事件聚类、朝向统计、隐私区域、状态流转
│   ├── db/                     # 本地 SQLite 的 Drizzle Schema 与迁移
│   └── blog-schema/            # 游记文档模型：TipTap 节点、校验、重新生成的合并、公开版本、HTML 渲染（App、Worker、Web 共用）
└── docs/
```

`packages/core` 不能依赖 React Native、Expo 或 Cloudflare 专有 API，这样它可以同时在 App、Workers 和测试中运行。

### 7.1 应用层约定（M1）

**国际化。** 文案在 `apps/mobile/src/i18n/locales/<语言>/<命名空间>.json`，语言为 `en`、`zh-Hans`、`ja`。每个功能一个命名空间，文件名就是命名空间名（`sources`、`map`、`gallery`、`photo`、`fix`、`heading`）；`common` 放多个功能共用的词，`tabs` 放标签栏文案。新增命名空间只需新增三个文件：Metro 的 `require.context` 在构建时收集全部文件，没有需要手工登记的共享列表。页面用 `useTranslation('<命名空间>')`，跨命名空间写 `t('common:cancel')`；句子中需要等宽数字时用 `<Trans>`（文案里写 `<num>{{n}}</num>`）。带数量的文案用 `src/i18n/count.ts` 的 `tCount`（键 `<key>` 和 `<key>One`，每种语言都要有），不用 i18next 的复数键：后者依赖 `Intl.PluralRules`，Hermes 不一定提供。设备语言由 `packages/core` 的 `resolveLanguage` 决定，所有中文变体都落到 `zh-Hans`。

**主题。** 颜色、圆角、间距、字体和文字样式只从 `src/ui/theme.ts` 取；通用小组件（`Card`、`PrimaryButton`/`OutlineButton`、`Notice`、`MonoText`）在 `src/ui/`。M1 只做浅色主题，`app.json` 中 `userInterfaceStyle` 为 `light`。

**路由。** 路由参数和跳转函数集中在 `src/navigation/routes.ts`，功能之间用它互相跳转，不拼文件名。保留的页面文件现在是占位，由所属功能替换：`app/photo/[id].tsx`（参数 `id`）、`app/fix.tsx`（参数 `ids`，逗号分隔的照片 id）、`app/heading.tsx`（可选参数 `bbox`）、`app/(tabs)/gallery.tsx`（图库和时间轴同一页，右上角切换；筛选参数 `sourceId` 和 `status`，对应 `PhotoFilter` 的 `dataSourceId` 和 `statuses`）。

**引导。** `app/_layout.tsx` 用 `Stack.Protected` 做引导门：设置 `onboardingComplete` 为真之前只存在 `sources/select`（01 选择数据源）和 `sources/scan`（02 建立索引），App 从 01 打开；之后才有标签页和各功能页面。01 在用户点「授权并开始扫描」时创建数据源并把 `onboardingComplete` 置真；「我的」里的「添加来源」用 `sources/select?mode=add` 复用同一个页面。

**扫描。** 所有扫描结果只通过 `src/features/sources/scan-session.ts` 写入索引。进度存在 zustand 的 `scan-store.ts` 里，不属于任何页面，所以离开 02 页面扫描继续。每次 App 启动（完成引导之后）先检查各数据源的访问状态，再按「打开 App 时自动扫描」开关决定是否做增量扫描。

### 7.2 应用层约定（M2）

**路由。** M2 的页面和参数见 `src/navigation/routes.ts` 顶部的表和 `parse*` 函数：`/trips/new`（原型 16；`mode=backfill` 为事后补建，`start`/`end` 预填时间范围）、`/trips/[id]`（17；`day` 按天筛选，`view` 为 `events` 或 `timeline`）、`/note/new`（18，模态；`tripId`、`poiId`、`from`）、`/note/[id]`、`/poi/pick`（19，模态；`lat`、`lng`、`purpose`、`requestId`、`poiId`），以及「我的」里的 S4、S5、S7 工具页（`/me/s4`、`/me/s5`、`/me/s7`）。底部的「＋」不是页面：标签栏拦截点击并打开 `/note/new`。

**选择器的返回值。** 选择地点这类页面通过 `src/navigation/picker-result.ts` 返回结果：调用方用 `newRequestId()` 生成键，放进路由参数；选择页调用 `resolvePickerResult(requestId, 结果)` 后返回；调用方用 `usePickerResult(requestId)` 读取，用完调用 `consumePickerResult`。未选择就离开则不产生结果。`/poi/pick` 的结果类型是 `PoiPickResult`（`poiId`：选择页已经把地点写入 `pois`，所以返回本机 `pois.id`；`null` 表示清除地点）。

**旅行模式状态。** `features/trips/active-trip.ts` 的 `useActiveTrip()` 实时返回进行中的主题（对应 `@hereandthen/db` 的 `activeTripQuery`）；`features/trips/TravelModeBar.tsx` 是地图、旅程页和随手记共用的「旅行模式 · 名称 · 第 N 天」胶囊，点击进入 `/trips/[id]`，没有进行中的主题时不渲染。天数用 `packages/core` 的 `tripDayNumber`（按当地日历天）。

**M2 待定问题的决定（地基阶段）。** 一条记录只属于一个主题（见 3.2）。忘记关闭旅行模式：M2 不自动结束；只在 App 打开时，如果距离最近一条记录或轨迹点超过 24 小时，就在旅程页提示是否结束（不需要通知权限）。轨迹本身和自定义地点是否对他人可见：M2 都只存本机（`track_points` 没有同步列；自定义地点是 `pois` 中 `provider = 'custom'` 的行），留到 M3 决定。实地打卡的判定标准由随手记功能实现，`LocationFix.mocked` 可用于排除模拟定位。

**旅程（trips，M2）。** 事件划分、路线、相册识别的纯逻辑在 `packages/core`（`trip-events.ts`、`trip-route.ts`、`trip-suggestions.ts`、`trip-view.ts`、`calendar.ts`），数据库读写在 `packages/db`（`trip-data.ts`、`trip-writes.ts`，只构造查询，由应用在事务里执行）。要点：(1) 事件阈值默认 200 m 和 45 分钟，距离按事件已有记录的质心计算，两个不同的 POI 一定分成两个事件，同一 POI 不论距离都归为一个事件；事件是派生数据，主题结束和成员变化时重建（`events.manual` 的保留，但 M2 没有合并或拆分的界面，决定不做）。(2) 常住地不是设置：取整个图库中「有照片的天数最多」的 0.1 度网格（并列时取照片最多的），离它 50 km 以内算在家；一段连续的离家照片只要覆盖至少两个日历天、至少 5 张、中间没有回家的照片、停顿不超过 3 天，就建议为旅程；建议的键是第一张照片的当地日期加上它所在的 0.1 度网格，所以之后追加照片不会让已忽略的建议再次出现。(3) 自动归入只在旅行模式期间发生：每次扫描完成（`scan-store.ts` 的 `joinActiveTrip`）、结束旅行和补建旅程时调用 `features/trips/membership.ts` 的 `assignToActiveTrip`/`assignToTrip`。(4) `useLiveQuery` 只监听 FROM 的那张表，所以改动主题的成员后会同时更新 `trips.updated_at`。(5) 补建旅程的日期选择是应用内的月历（`DatePickerModal`），没有新增原生依赖。

### 7.3 应用层约定（M3）

M3 分地基阶段和功能阶段。地基阶段（本节）定下共享契约：一个本地迁移、D1 schema 和迁移、纯规则、API 绑定和登录中间件、App 的路由契约和平台接口、全部新依赖。各功能（账号 #23、同步 #24、照片权限和批量设置 #25、公开确认和隐私区域 #26、公开地图 #27）在这些契约上实现，不再改这些共享文件。

**M3 待定问题的决定。**

| # | 问题 | 决定 |
|---|---|---|
| 1 | 何时要求登录 | 本地模式永远不需要账号。第一次 Cloud 操作时才要求登录：把任何照片设为 Cloud 私人或公开、打开「新照片自动同步到 Cloud」、发布。添加隐私区域不需要账号（登录后才同步）。注册需要邀请码；登录用邮箱一次性验证码（Better Auth `emailOTP`，Resend 发信）；M3 不提供 Google 登录 |
| 2 | 首次登录时的本地数据 | 所有同步表里 `owner_id IS NULL` 的本地行归登录用户（`claimUnowned`）。只有不是 `localOnly` 的照片会上传，隐私区域都会同步。退出登录保留全部本地数据并停止同步。属于另一个账号的行（同一部手机的第二个账号）永远不会被推送 |
| 3 | 多设备 | M3 推送本机的 Cloud 照片和隐私区域，并拉取变化。拉到的照片行如果 id 在本机不存在就忽略（显示别设备的照片需要「没有本地原图的索引行」，留到以后）；拉到的隐私区域正常插入或更新 |
| 4 | 原图被删除 | Cloud 照片保留：索引行保留，原图标为 `missing`（与现在一样），云端副本不动 |
| 5 | 设为仅本地会删除云端副本 | 至少有一个副本会被删除时弹确认框「删除 N 个云端副本」（`countReplicasToDelete`） |
| 6 | 添加或修改隐私区域 | 本机上落入新范围的 `cloudPublic` 照片立即变为 `cloudPrivate`（告诉用户数量，`enforcePrivacyZones`）；Worker 在推送隐私区域时重新计算可见性，并在提供公开照片时再检查一次，所以立即排除。照片位置改变同样要检查：补充位置（设置或清除）、扫描更新了已有照片的坐标、从服务器采用的区域，都在同一事务里调用 `enforcePrivacyZones`（App 里是 `features/privacy-zones/made-private.ts` 的 `enforceZones`），并用 `tellMadePrivate` 告诉用户。没有账号时撤下只发生在本机：提示「已在本机改为私人，登录后才会从公开地图撤下」并给出登录入口 |
| 7 | 被他人保存的照片 | 公开确认页用一句话说明：撤回公开会停止展示，但收不回别人已经保存的副本 |
| 8 | 存储额度 | M3 不设额度；记录 `replica_bytes`，以后可以显示用量 |
| 9 | 上传画质与公开展示尺寸 | 两个不同的设置，文案不同：照片权限页「Cloud 副本画质」（原图 \| 长边 2048px，默认原图）决定副本；公开确认页「公开展示尺寸」（长边 2048px \| 原图，默认长边 2048px）决定公众看到的大小，不会大于副本（`effectivePublicSize`） |
| 10 | 举报和审核 | 推迟（前期只有朋友） |
| 11 | 轨迹点和自定义地点 | M3 仍只存本机（M2 推迟下来的决定） |

**本地数据（迁移 `0004_m3_cloud`）。** 新列、表和索引见第 3.2 节的「Cloud 数据（M3）」。枚举：`replica_state` 为 `none`（默认）\| `pendingUpload` \| `uploaded` \| `pendingDelete` \| `failed`；`replica_quality` 为 `original` \| `long2048`；`public_location` 为 `exact` \| `approx500m`；`public_time` 为 `minute` \| `date`；`public_size` 为 `long2048` \| `original`；`privacy_zones.kind` 为 `home` \| `work` \| `other`。`public_heading`、`public_device` 是可空布尔值，`public_*` 和 `published_at` 为空表示从未公开；从公开改回私人时这些值保留（下次公开确认页可以沿用），是否公开只看 `storage_state`。索引：`photo_records_storage_state`（按状态统计）、`photo_records_updated`（推送按 `updated_at`）、`photo_records_replica_queue`（`replica_state`、`updated_at`，部分索引，只含 `replica_state NOT IN ('none', 'uploaded')`；SQLite 只对重复了这个条件的查询使用部分索引，所以上传队列的查询要加上 `replicaWorkSql`）、`privacy_zones_updated`。`app_settings` 增加：`cloudAutoSync`（默认假）、`cloudWifiOnly`（真）、`cloudReplicaQuality`（`original`）、`publicDefaultLocation`（`exact`）、`publicHideDevice`（真），以及同步引擎自己用的 `syncOwnerId`（游标属于哪个账号，换账号时重置）、`syncPullCursor`（上次拉取返回的不透明游标）、`syncPushedAt`（`updated_at` 不大于它的行已推送）。

**存储状态的写入规则。** 界面只通过 `@hereandthen/core` 的 `planStorageChange` 加 `@hereandthen/db` 的 `applyStorageChange` 改变照片的 `storage_state`（`changeStorage` 把读取状态、规划和写入合成一步）；同步引擎只响应 `replica_state` 和 `updated_at`。规划按产品功能说明的「状态流转规则」：

| 切换 | 动作 | 写入 | 完成后提示（`summary` 字段） |
|---|---|---|---|
| 仅本地 → Cloud 私人 | 上传 | `replica_state = pendingUpload`，`replica_quality` 取设置 | `upload` |
| 仅本地 → Cloud 公开 | 先上传再公开 | 同上，并写入公开选项和 `published_at` | `uploadAndPublish` |
| Cloud 私人 → Cloud 公开 | 只改可见范围，不重新上传 | 保持副本状态，写入公开选项 | `publish` |
| Cloud 公开 → Cloud 私人 | 从公开地图撤下，副本保留 | 只改 `storage_state` | `unpublish` |
| Cloud 私人 / 公开 → 仅本地 | 删除副本 | `replica_state = pendingDelete` | `deleteReplica` |
| 目标是公开但照片在隐私区域内 | 跳过，保持原状态 | 不写 | `skippedPrivacyZone` |
| 已经在目标状态 | 不写 | 不写 | `unchanged` |

每张照片单独判断，`summary` 各项之和等于 `total`。需要副本时：已是 `uploaded` 或 `pendingUpload` 的保持，其余（`none`、`failed`、`pendingDelete`）重新排队，并清掉 `replica_error` 和 `replica_attempts`。不需要副本时：`none` 保持，其余一律排 `pendingDelete`（包括 `pendingUpload` 和 `failed`，因为上传可能正在进行或做了一半；删除不存在的副本算成功）。同步引擎的职责：`pendingUpload` → 按 `replica_quality` 上传，成功后写 `uploaded`、`replica_bytes`；失败累加 `replica_attempts`、记 `replica_error`，达到上限后写 `failed`；`pendingDelete` → 推送这一行（`storage_state = localOnly`），服务端收到后删除对象，推送被接受后写 `none` 并清掉 `replica_quality`、`replica_bytes`（没有单独的删除接口）；上传完成时本地只在这一行仍是 `pendingUpload` 时写 `uploaded`，否则保持 `pendingDelete`，由随后的推送删掉刚上传的对象（服务端的确认接口对已是仅本地的行也会删掉对象）。原图缺失、无权限或只在云端（`source_status` 不是 `available`）的照片无法上传，直接写 `failed` 和 `replica_error`（`originalMissing` / `originalNoAccess` / `originalCloudOnly`），不再重试；`failed` 不能用 `changeStorage` 重新排队（规划器视为「已在目标状态」），用 `features/cloud` 的 `retryReplica(ids?)`。公开只使用副本，从不读原图。

**同步模型。**

- *线上类型*（`@hereandthen/core` 的 `sync-protocol.ts`）：`SyncPhotoRow` 只有可以离开设备的字段：元数据、修正、`storage_state`/`replica_state`/`replica_quality`/`replica_bytes`、公开选项、`updatedAt`、`deletedAt`。**永远不发送**来源引用（`sourceKind`、`sourceId`、`dataSourceId`、`fingerprint`、`sourceStatus`）、主题 / 事件 / 地点链接、`replica_error`、`replica_attempts`、`owner_id`。`@hereandthen/db` 的 `toSyncPhotoRow` / `toSyncPrivacyZoneRow` 只拷贝这些字段；Worker 用 `parseSyncPhotoRow` / `parseSyncPrivacyZoneRow` 校验，多余的字段被丢弃，缺字段或取值不合法就整行拒绝。
- *推送*：选择 `owner_id = 当前账号 AND storage_state <> 'localOnly' AND updated_at > syncPushedAt` 的照片，以及同一账号下的隐私区域（含软删除的）。一次最多 `SYNC_PUSH_MAX_ROWS`（200）行，隐私区域先于照片处理（Worker 用最新的区域重算 `pub_*`）。响应分 `accepted` 和 `rejected`；`stale`（服务端的行更新）附带服务端的行，客户端按拉取到的行处理。`updatedAt` 比服务端时钟早 `SYNC_MAX_CLOCK_SKEW_MS`（5 分钟）以上的行以 `clockSkew` 拒绝。收窄公开范围的行在时钟偏差内不会被「较晚者为准」压回去：公开照片被改为不公开 / 仅本地 / 删除，或隐私区域被重新添加 / 扩大半径（同一中心），只要 `updatedAt` 不比库中的行早 `SYNC_MAX_CLOCK_SKEW_MS` 以上就接受，并以 `max(推送的 updatedAt, 库中 updatedAt + 1)` 存储，所以各设备（包括推送的这台，在随后的拉取里）的 `lwwWinner` 都会采用它，快钟设备的「公开」不会盖掉另一台的撤回。其余变化（公开、编辑、缩小或移动或删除隐私区域）仍严格按 `updatedAt`。照片被设为仅本地时，只有 `replica_state = pendingDelete` 的行还会推送一次（服务端据此删除对象，见第 7.3 节末尾的「Cloud 同步与副本」）；服务端从未收到过的照片不会被创建。
- *拉取*：请求带 `cursor`（第一次为空），响应有 `photos`、`privacyZones`、新的 `cursor` 和 `hasMore`。游标是服务端 `server_seq` 的字符串，只前进。拉到的照片行 id 不在本机就忽略（决定 3），在本机则按 `lwwWinner` 决定；隐私区域按 id 插入或更新，之后调用 `enforcePrivacyZones`。
- *最后写入为准*：`updatedAt` 较晚者胜（设备时钟）。时间相同时结果必须与哪一边是「本地」无关，否则两台设备会永远保留不同的行：删除的行胜过未删除的，其次比较排序键后的 JSON 文本，较大者胜；完全相同则什么也不做（`lwwWinner`）。
- *领取（`claimUnowned`）*：见决定 2。已经是 Cloud 状态的照片和全部隐私区域的 `updated_at` 被设为领取时间，使下一次推送带上它们；`localOnly` 照片只写 `owner_id`。
- *服务端归属*：`cloud_photos.id` 和 `privacy_zones.id` 是主键（公开图片路由只用照片 id 定位），所以写入必须带上「冲突时只有同一 `owner_id` 才允许更新」的条件，否则客户端发别人的 id 就能覆盖别人的行。
- *`server_seq`*：D1 只有一个写入者，`db.batch([...])` 在一个事务里按顺序执行。每写一行，批里先执行 `bumpServerSeq`（计数器行加一，首次使用时自动创建），再写入 `server_seq = currentServerSeq` 的那一行。号码唯一、按提交顺序递增，所以读到 10 之后不会再冒出提交晚的 9（`apps/api/src/db/seq.ts`）。

**D1 表（`apps/api/src/db/schema.ts`，迁移 `0000_m3_cloud`）。**

| 表 | 内容 |
|---|---|
| `user`、`session`、`account`、`verification` | Better Auth 的核心表，字段名按 1.7.14 配合 drizzle 适配器、`emailOTP` 和 `bearer` 插件（两个插件不加表）。时间是毫秒整数（`timestamp_ms`）。一次性验证码存在 `verification`。`user.name` 是显示名（拍摄者） |
| `invite_codes` | `code`（主键，已规范化：大写，不含空格、短横线和下划线，即 `normalizeInviteCode` 的结果）、`created_by`、`note`、`max_uses`（默认 1）、`used_count`、`expires_at`（空为不过期）、`created_at`。M3 没有管理界面，邀请码用 `wrangler d1 execute` 手工插入 |
| `cloud_photos` | `owner_id` 加 `SyncPhotoRow` 的全部字段，加 `blob_key`（`<用户 id>/<照片 id>`），加由 `computePublicFields` 算出的 `pub_visible`、`pub_lat`、`pub_lng`、`pub_approx`、`pub_heading_deg`、`pub_taken_at`、`pub_taken_offset_min`、`pub_taken_date`、`pub_make`、`pub_model`、`pub_focal_length_mm`，加 `server_seq`。索引 `(pub_visible, pub_lat, pub_lng)` 服务公开地图的视野查询，`(owner_id, server_seq)` 服务拉取。`src/db/public-columns.ts` 的 `publicColumnsFor` 从一行和用户的隐私区域得到 `pub_*` 列。`pub_*` 只是视野 / 筛选 / 排序用的预过滤，公开响应不直接读它们（见「可见性」） |
| `privacy_zones` | `owner_id` 加 `SyncPrivacyZoneRow` 的字段加 `server_seq`，索引 `(owner_id, server_seq)` |
| `sync_counter` | `name`、`value`；一行 `server_seq`，见上 |

**公开规则（`@hereandthen/core` 的 `public-rules.ts`，Worker 和 App 共用）。**

- *公开选项*：`PublicOptions`，默认 `DEFAULT_PUBLIC_OPTIONS`：位置精确、显示朝向、时间仅日期、隐藏设备、展示尺寸长边 2048px。
- *约 500 m 位置*（`approximateLocation`）：纬度按 0.0045°（约 500 m，南北极之间正好 40 000 行）分行；每行按该行中间纬度切成整数个约 500 m 宽的列，列宽 `360 / floor(360 / (0.0045 / cos(纬度)))` 度，从经度 -180 起算。返回格子中心点，结果保留 6 位小数。同一个格子永远得到同一个点，离真实位置最多约 360 m（极点附近格子更大）。整数列数让不同 JS 引擎的浮点差异不会改变格子。
- *时间*（`publicTime`）：`date` 精度只给拍摄地的当地日期（`YYYY-MM-DD`，用原图的 UTC 偏移，偏移未知按 UTC）；`minute` 精度另给截断到分钟的 UTC 毫秒，并附 `takenOffsetMin`，让 App 显示照片自己的当地时间。
- *可见性*（`computePublicFields`）：只有同时满足这些条件，照片才在公开地图上：`storage_state = cloudPublic`；副本 `uploaded`；经过公开确认页（位置和时间选项非空）；有位置；有效位置（修正完整则用修正，否则用原图）在所有隐私区域之外。隐私区域按精确位置判断，不按模糊后的位置。朝向只在 `public_heading` 为真时给出；设备信息（品牌、型号、焦距）只在 `public_device` 为真时给出。不可见时所有字段为空。Worker 在写入照片、推送隐私区域时重新计算 `pub_*` 列；提供公开照片时不信任这些列：响应的每个字段都在当时用 `computePublicFields` 对着库里的源列和用户当前的隐私区域重新算出，`pub_*` 只用来在 SQL 里找候选行（视野、`since`、`headingOnly`、排序）。确认上传和隐私区域重算对 `pub_*` 的写入都带 `server_seq` 乐观保护（见「Cloud 同步与副本」）。
- *图片*：`GET /public/photos/:id/image?variant=thumb|display`，只能经过 Worker 输出，不暴露 R2 地址。`thumb` 长边 320 px，`display` 为发布的尺寸（长边 2048 px，或副本是原图时的原图），都经 Cloudflare Images 转换并去除全部元数据。
- *接口*（`public-api.ts`）：`GET /public/photos?bbox=west,south,east,north&since=<UTC 毫秒>&headingOnly=1&limit=<默认 200，最大 500>`，不需要登录；`since` 过滤拍摄日期不早于该时刻 UTC 日期的照片（「只看近一年」）。响应 `PublicPhotosResponse`：`photos: PublicPhotoDto[]`、`total`（区域内总数）、`photographers`（拍摄者人数）、`truncated`。`PublicPhotoDto` 有 `id`、`lat`、`lng`、`approx`、`headingDeg`、`takenAt`、`takenOffsetMin`、`takenDate`、`photographer { id, name }`、可选的 `device`、`width`、`height`。

**账号契约。** 账号功能把 `betterAuth()` 配在上面的表上：`drizzleAdapter(createDb(env.DB), { provider: 'sqlite', schema: { user, session, account, verification } })`，`emailOTP({ otpLength: OTP_LENGTH, expiresIn: OTP_EXPIRES_IN_SECONDS, sendVerificationOTP })`（`@hereandthen/core` 的 `account.ts`，6 位、10 分钟；发信走 Resend），`bearer()`。注册先校验邀请码（`used_count < max_uses` 且未过期），创建用户时在同一批里把 `used_count` 加一。`src/auth/session.ts` 的 `requireUser` 是其余路由用的中间件：读 `Authorization: Bearer <会话令牌>`（原始令牌，或 bearer 插件签名后的 `令牌.签名`，取第一个点之前的部分），在 `session` 表里查未过期的会话及其 `user`，设置 `c.var.user = { id, name, email }`；否则返回 `401 { "error": "unauthorized" }`。路由用 `c.get('user')` 读取，Hono 的类型用 `AuthVariables`。账号功能保留了这个实现（直接查 `session` 表），没有换成 `auth.api.getSession`。测试里用 `apps/api/test/helpers.ts` 的 `createTestUser(env, { name?, email? })`（直接插入用户和会话，返回 `{ userId, token, name, email }`）和 `bearer(token)`（请求头）。

**API 绑定与密钥。** `Bindings`（`apps/api/src/index.ts`）：`DB`（D1）、`PHOTOS`（R2）、`IMAGES`（Cloudflare Images）、`POI_CACHE`（KV）、变量 `ENVIRONMENT`、可选的 `PUBLIC_BASE_URL`、`AUTH_BASE_URL`（Worker 有域名之后再设）。密钥（`CloudSecrets`，永远不进 git；部署用 `wrangler secret put <名字> --env dev|prod`，本地用 `apps/api/.dev.vars`，模板见 `apps/api/.dev.vars.example`，`.dev.vars` 已被 git 忽略）：`BETTER_AUTH_SECRET`、`RESEND_API_KEY`、`MAIL_FROM`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_ACCOUNT_ID`、`R2_BUCKET`。测试：`vitest.config.ts` 用 `readD1Migrations('./migrations')` 读迁移，`test/setup.ts` 对每个测试文件用 `applyD1Migrations` 应用，R2 用本地桶，密钥给固定的测试值。

**App 契约。**

| 路由 | 文件 | 所属功能 | 参数 |
|---|---|---|---|
| `/account/sign-in`（模态） | `app/account/sign-in.tsx` | 账号 #23 | `reason?`：`SignInReason`（`cloudStorage`、`autoSync`、`publish`、`privacyZones`、`account`），让页面说明为什么要账号 |
| `/account` | `app/account/index.tsx` | 账号 #23 | 无（账号详情、退出登录） |
| `/permissions` | `app/permissions/index.tsx` | 照片权限 #25 | 无（12） |
| `/permissions/batch` | `app/permissions/batch.tsx` | 照片权限 #25 | `requestId?`：预选的照片（13） |
| `/publish`（模态） | `app/publish.tsx` | 公开确认 #26 | `requestId`：要公开的照片（14） |
| `/privacy-zones/[id]` | `app/privacy-zones/[id].tsx` | 公开确认 #26 | `id`：区域 id，或 `new` |

页面文件在所属功能实现之前是占位（`Placeholder`），`app/_layout.tsx` 已登记全部 `Stack.Screen`（在引导门之内），功能实现只替换页面主体。`routes.ts` 增加 `routes.signIn`、`account`、`permissions`、`permissionsBatch`、`publish`、`privacyZone` 和 `parseSignInParams`、`parseBatchParams`、`parsePublishParams`、`parsePrivacyZoneParams`。公开地图（11）仍是地图页的一个图层，没有新路由。「我的」页（`SourcesScreen`）新增两行：账号（已登录去 `/account`，否则 `requestSignIn('account')`；没有服务器配置时置灰）和照片权限（去 `/permissions`）。

照片 id 列表可能有几千个，不放进 URL：`navigation/selection-handoff.ts` 的 `putSelection(ids)` 返回 `requestId`，接收页用 `takeSelection(requestId)`（取走）或 `peekSelection`（保留，用完 `dropSelection`）读取；内存存储，没有取走的最多保留 8 个，应用被杀后丢失（接收页当作「没有选择」）。

账号状态：`features/account/account-store.ts` 的 `useAccount()`（`status` 为 `unknown` \| `signedOut` \| `signedIn`，加 `user`）和 `requestSignIn(reason): Promise<boolean>`。Cloud 操作前调用它：已登录立即返回真；否则打开登录页，登录成功返回真，用户关闭返回假；没有服务器配置（`appConfig.features.cloud` 为假）时直接返回假。登录页必须在成功后调用 `finishSignInRequest(true)`、未登录就被关闭时调用 `finishSignInRequest(false)`。`refreshAccount()` 在 App 启动时读取已保存的会话。

`platform/auth/`：`AuthProvider` 有 `isSupported()`、`getSession()`、`requestCode(email, intent, signUp?)`、`verifyCode(email, code, signUp?)`、`signOut()`、`authHeaders()`；失败时抛 `AuthError`，`code` 为 `unsupported`、`network`、`invalidEmail`、`noAccount`、`accountExists`、`invalidCode`、`invalidInvite`、`rateLimited` 或 `unknown`。`adapter.ts` 是账号功能的实现（见下面的「账号（#23）」）。`platform/network/`：`NetworkMonitor` 有 `isSupported()`、`getNetworkState(): Promise<{ connected, wifi }>`、`subscribe(listener)`。`appConfig.features.cloud` 在配置了 API 地址时为真。

**地基阶段留给功能阶段的事。** 邀请码的创建界面（M3 用手工 SQL，见下面「账号（#23）」）。其余各项（副本上传和删除的接口、`syncPushedAt` 的推进和重试、Better Auth 邮件模板、公开图片的 `Cache-Control`）已由所属功能决定，见下面各段。需要改共享契约时先改本文。

**公开确认、隐私区域与公开接口（#26）。** 公开确认页、隐私区域编辑页和 Worker 的公开接口。

- *公开确认页*（`app/publish.tsx`，`features/publish/`）：用 `peekSelection(requestId)` 读照片 id（页面关闭时 `dropSelection`；选择过期就显示空状态），可用于一张或多张照片。选项初值来自 `initialPublicOptions`（`publicDefaultLocation`、`publicHideDevice`，其余为 `DEFAULT_PUBLIC_OPTIONS`）。页面上的数字全部来自 `previewPublish`（`@hereandthen/core` 的 `publish-form.ts`，内部调用 `planStorageChange`，按当前隐私区域计算）：「公开 N 张」的 N 是真正会被公开的照片，不含隐私区域内的、也不含已经公开的；「将先上传」只数会上传的仅本地照片；没有位置的照片可以公开但不会出现在地图上，页面会说明。选 原图 时，如果副本是长边 2048px（现有副本的 `replica_quality`，或将要上传的新副本取「Cloud 副本画质」），页面按 `effectivePublicSize` 说明公开时仍是 2048px。点「公开」先 `requestSignIn('publish')`，再在一个事务里 `changeStorage`（目标 `cloudPublic`，带所选 `PublicOptions`），成功后关闭页面并提示 `publishOutcome` 的结果（上传并公开 N 张 / 公开 N 张，跳过的隐私区域照片数）。别的功能的入口：`putSelection(ids)` 后 `router.push(routes.publish({ requestId }))`。
- *隐私区域编辑页*（`app/privacy-zones/[id].tsx`，`features/privacy-zones/`）：名称、类型（家 / 公司 / 其他，默认半径 500 / 300 / 200 m）、地图中心加固定图钉、半径预设（100 / 200 / 300 / 500 / 1000 m，不在预设里的已有半径也显示）、实时的「范围内 N 张照片」（`photosNearZoneQuery` 加 `photosInsideZone`，同时数出其中已公开的）。地图用 `PhotoMap`，新增了加法式的 `circle` 属性（`MapCircle`，半透明圆加描边，轮廓来自 `circleRing`）；「当前位置」按钮走 `locationProvider`，新区域在拿到定位后自动移到当前位置。保存是一个事务：插入或更新区域（新区域在已登录时写入 `owner_id`），然后 `enforcePrivacyZones`；有公开照片被转为 Cloud 私人时弹窗告知数量（决定 6）。删除是软删除，照片状态不变。没有账号也能使用。导出：`saveZone`、`removeZone`、`ZONE_KIND_ICONS`（`features/privacy-zones/`）。
- *Worker 公开接口*（`apps/api/src/public/`，不需要登录，挂在 `/public`）：`GET /public/photos` 按 `pub_visible = 1` 和 `pub_lat` / `pub_lng` 查视野（`west > east` 的框跨过日界线），`since`（比较 `pub_taken_date`，没有日期的照片被排除）、`headingOnly`（`pub_heading_deg` 非空）、`limit`（默认 200，最大 500）；按拍摄日期新到旧排序；`total` 和 `photographers` 是限制前的数量；`pub_*` 列只用来在 SQL 里找候选行；返回的每一行都用 `computePublicFields` 对着库里的源列和照片主人当前的隐私区域（先用 `privacyZoneBox` 粗筛）重新算出，响应只含这个结果里的公开值（位置、朝向、时间、设备信息都不会来自过期的 `pub_*`），再按新值检查视野、`since` 和 `headingOnly`；不可见或不再符合筛选的被丢弃并从 `total` 里扣掉（只复核本次返回的行）。`since` 超过 8.64e15（`Date` 的上限）返回 400。`width` / `height` 是 `display` 图的像素尺寸（按 EXIF 方向交换、按有效展示尺寸封顶），未知时为 0。`Cache-Control: public, max-age=30`。查询参数不合法返回 400。
- *公开图片*（`GET /public/photos/:id/image?variant=thumb|display`）：只有 `pub_visible` 且复核通过的照片才有；不存在、非公开、被删除、在隐私区域内、副本缺失都返回同样的 404（没有任何细节）。从 R2 读 `blob_key`，经 `IMAGES` 绑定缩放：`thumb` 长边 320，`display` 长边 2048（`publicSize` 为原图且副本是原图时不缩放，`effectivePublicSize`），输出 WebP。绑定的输出选项里没有 `metadata`（那是 URL 形式的参数）；Cloudflare 文档说明除 JPEG 外的输出格式一律丢弃全部元数据，JPEG 默认还会保留 EXIF 版权标签，所以用 WebP 保证不带任何 EXIF；EXIF 方向会先应用到像素上。没有绑定返回 503，转换失败（不是图片，或超过绑定 20 MB 的输入上限）返回 502，**永远不回退到返回 R2 原对象**。`Cache-Control: public, max-age=600`（不带 `stale-while-revalidate`）：撤回公开后，已缓存的图片最多再存活十分钟。`createPublicRoutes({ images })` 可以替换绑定，测试用它注入假的 `IMAGES`；另有一个测试用本地绑定走完整条路径。

**照片权限与批量设置（#25）。** 12 照片权限在 `app/permissions/index.tsx`，13 批量设置在 `app/permissions/batch.tsx`，代码在 `apps/mobile/src/features/permissions/`。存储状态只通过 `change-storage.ts` 的 `applyStorage`（一个事务里 `changeStorage`，隐私区域取自 `listPrivacyZonesQuery`，副本画质取自设置 `cloudReplicaQuality`）改变；批量页只会设为仅本地或 Cloud 私人，Cloud 公开是 `putSelection(ids)` 后 `routes.publish({ requestId })`，由公开确认页应用，这里不写。设为仅本地前用 `countReplicasToDelete` 判断，大于 0 才弹「删除 N 个云端副本」；设为 Cloud 私人前先 `requestSignIn('cloudStorage')`，打开「新照片自动同步到 Cloud」前先 `requestSignIn('autoSync')`，被取消就保持关闭。完成提示由计划的 `summary` 按类别拼成（`@hereandthen/core` 的 `summaryParts` 决定哪些类别出现，`summary-text.ts` 用 `tCount` 键拼句）。批量页的选择是照片 id 的 `Set`（`@hereandthen/core` 的 `batch-selection.ts`：`toggleId`、`setIds`、`toggleAll` 等，全选只做一次 `new Set(ids)`，不为每张照片建对象）；列表复用 `groupTimeline` 按日分组，再用 `buildBatchItems` 拍平成组头加每行 4 张，交给 FlashList；隐私区域照片集合由 `idsInPrivacyZones` 在内存里一次算出。读取用 `@hereandthen/db` 的 `batchPhotosQuery`（在图库列表的列上加 `storageState`、`replicaState`）和 `photoIdsByStorageQuery`（`permission-photos.ts`，只读）。预选来自 `requestId`：用 `peekSelection` 读取、离开时 `dropSelection`，这样页面被重建也不丢；只预选一张时（照片详情）列表会滚到它。入口：图库右上角的图标进 `/permissions`、「选择」进不预选的批量页；照片详情的「存储与可见」显示存储状态和 Cloud 副本状态（待上传 / 已上传 / 正在删除 / 上传失败及最近的错误），按钮「修改存储与可见范围」用 `putSelection([id])` 打开批量页；副本上传失败（`failed`）的照片可以重新排队，但不经过 `planStorageChange`（它对已在目标状态的照片不写入）：照片详情的「重新上传」按钮对这一张调用 `retryReplica([id])`，照片权限页在有上传失败的照片时显示「全部重试」（`retryReplica()`，数量来自 `useCloudStatus().failedUploads`）；两处在未登录时先 `requestSignIn('cloudStorage')`。撤回动作需要服务器知道：「全部公开照片改为私人」和批量页的「仅本地」在未登录且涉及有服务器状态的照片（`storageState` 不是 `localOnly` 或 `replicaState` 不是 `none`，`countWithServerState`）时，先 `requestSignIn('cloudStorage')`，被取消就什么也不改。`applyStorage`、公开确认页和自动同步只改 `owner_id` 为空或属于当前账号的照片（`changeOwnStorage` / `splitByOwner`）；属于同一部手机上另一个账号的照片保持原状（同步引擎不会推送它们，排进去的 Cloud 变更永远不会执行），并告诉用户有多少张没有改动。没有服务器配置（`appConfig.features.cloud` 为假）时 Cloud 同步、公开默认值和批量页的 Cloud 按钮置灰并说明，总览和隐私区域照常可用，隐私区域不要账号。文案命名空间 `permissions`（en、zh-Hans、ja）。

**公开地图（#27）。** 公开层是地图页（`features/map/MapScreen.tsx`）的第二个图层，不是新页面：在「图层与筛选」里选「公开照片」后，搜索框变成「搜索公开照片」，菜单显示「只看近一年」「只看有朝向」「叠加我的照片」三个开关（`PublicMapFilters`，叠加默认开，和原型一致；任何开关偏离默认值时菜单按钮显示提示点），底部面板换成 `features/explore/ExplorePanel`。纯逻辑都在 `packages/core/src/public-map.ts`（有测试）：`publicQueryFor` 把视野和开关变成 `PublicPhotosQuery`（视野按 API 的要求规整，经度折回 ±180，跨度达 360° 就取整个经度范围；`since` 取 365 天前的 UTC 日零点，一天内不变，所以缓存键稳定），`publicQueryKey`（框取四位小数）、`viewportMoved`、`formatPublicTaken`、`sortPublicPhotos`、`ResponseCache` 和面板状态的 `exploreReducer`。数据只在三种时机请求：进入公开层、切换开关、点「在此区域搜索」；平移和缩放只设置 `moved`，当前视野有不到 75% 落在上次搜索的范围内，或上次结果被截断（`truncated`）而视野缩到不足原范围的一半时，才显示「在此区域搜索」。`features/explore/public-api-client.ts` 不带登录调用 `GET /public/photos`（10 秒超时，新请求中止旧请求，错误类型 `notConfigured`、`offline`、`timeout`、`server`、`badResponse`），`useExplore` 缓存最近 20 个查询的结果，5 分钟后过期，所以撤回的照片最迟几分钟后消失，「重试」绕过缓存；没有服务器配置时不发任何请求，面板只显示说明。标记由 `PhotoMap` 的 `publicPhotos`、`selectedPublicId`、`onSelectPublicPhoto` 画出：独立的 GeoJSON 数据源（原生聚合，方形图标和带方形色块的胶囊，由 `generate-icons.py` 生成），视野内未聚合的前 60 张叠加 `expo-image` 缩略图（`thumb`，经 `publicImagePath`），选中的那张始终画在最上面并带橙色边框；朝向扇形和虚线圈与「我的」相同，我的照片图层画在公开层之上；约 500 m 的位置（`approx`）按格子中心原样绘制，卡片上有「约 500 m」小标签。搜索任意地点复用 `poiProvider.search`（Worker 的 POI 代理），结果只用来移动相机，不写入 `pois`。底部面板的照片卡片（`takenAt` 与 `takenOffsetMin` 同时有时显示照片当地时间，否则显示 `takenDate`；朝向是 8 方位名加度数，没有则「方向未知」）与地图双向联动，点卡片选中它、地图移到那张照片，并打开公开照片详情页（#32；最简的全屏大图已去掉）；路线和游记两个标签见第 7.4 节（#30）。公开请求的视野包含被底部面板盖住的部分，所以数量按整个视野计算。

**账号（#23）。** *Worker。* `createAuth(env)`（`src/auth/create-auth.ts`）每个请求创建一次 Better Auth，挂在 `/auth`（`AUTH_BASE_PATH`），`app.route('/auth', authRoutes)`；`authRoutes` 只放行 `POST /auth/email-otp/send-verification-otp`、`POST /auth/sign-in/email-otp`、`GET /auth/get-session`、`POST /auth/sign-out`，其余 Better Auth 路由（密码、改邮箱、删除账号等）一律 404。基础地址取 `AUTH_BASE_URL`，其次 `PUBLIC_BASE_URL`，再次请求自己的来源。`wrangler.jsonc` 增加了 `compatibility_flags: ["nodejs_compat"]`：Better Auth 用 AsyncLocalStorage 保存当前请求，没有它邀请码校验读不到请求。验证码一律走 `type: 'sign-in'`，请求体多带两个字段：`intent`（`signIn` 或 `signUp`）和注册用的 `inviteCode`、`name`。发信前检查：`signIn` 的邮箱必须已有账号（否则 `NO_ACCOUNT`），`signUp` 的邮箱必须没有账号（`ACCOUNT_EXISTS`），并且昵称合法（`INVALID_DISPLAY_NAME`）、邀请码存在且未用完未过期（`INVALID_INVITE`，只读检查，不消耗）；邮箱先 `normalizeEmail`。验证验证码之前，对没有账号的邮箱再做一次同样的邀请码和昵称检查，所以被拒绝的注册不会白白用掉验证码。邀请码在创建用户行时消耗：`databaseHooks.user.create.before` 里执行 `UPDATE invite_codes SET used_count = used_count + 1 WHERE code = ? AND used_count < max_uses AND (expires_at IS NULL OR expires_at > ?)`，没有命中行就抛 `INVALID_INVITE`，用户不会被创建；两个注册抢最后一次使用只会有一个成功。D1 没有跨语句事务，所以如果消耗之后用户行没有建成（例如同一邮箱的另一个注册先插入），请求结束时 `settleInvite` 把那一次退回。错误体是 `{ code, message }`，App 的 `toAuthError` 把 `INVALID_EMAIL`、`NO_ACCOUNT`、`ACCOUNT_EXISTS`、`INVALID_INVITE`、`INVALID_OTP`/`OTP_EXPIRED`/`TOO_MANY_ATTEMPTS`、HTTP 429 映射到 `AuthErrorCode`。验证码 10 分钟有效，每个验证码最多错 3 次。发信用 Resend 的 HTTP API（`fetch`，没有 SDK），邮件正文是中文、英文或日文（按请求的 `Accept-Language`，App 发送它自己的界面语言），只有纯文本和简单 HTML 两种；`ENVIRONMENT` 为 `dev` 且没有 `RESEND_API_KEY` 时用 `console.log` 打印验证码（看 `wrangler dev` 的输出），其他环境缺少密钥会让发送失败，验证码永远不会被记录或返回。Better Auth 自己会吞掉发信回调的错误并返回 200，所以回调把失败记在请求状态里，`after` 钩子再把它变成 500 `MAIL_FAILED`，App 不会等一封没有发出的邮件。限流：开启 Better Auth 的限流，验证码发送和验证每个 IP 每分钟 5 次（其他路径每分钟 60 次），IP 取 `cf-connecting-ip`。存储用自定义的 `d1RateLimitStorage`（`src/auth/rate-limit.ts`），一条原子的 upsert，计数放在 `verification` 表里（id 为 `rl:<键>`）：Worker 的每个实例共享计数，也不需要新表或迁移（Better Auth 自带的 `database` 存储需要 `rateLimit` 表，内存存储在 Workers 上每个实例各算各的）；固定窗口，过期的行在新窗口开始时清掉。App 的请求带 Cookie 但没有 `Origin`，会被 Better Auth 的 CSRF 检查拒绝，所以 Worker 里有一个很小的插件，把 `expo-origin` 请求头当作 `Origin`（与 `@better-auth/expo` 服务端插件相同的规则，Worker 不依赖该包），并把 `hereandthen://` 加入 `trustedOrigins`。会话 30 天。`GET /account/me` 返回 `{ id, name, email }`，`PATCH /account/me`（`{ name }`，`normalizeDisplayName` 后用 `isValidDisplayName` 校验，不合法 `400 { error: 'invalidName' }`）改名字，都在 `requireUser` 之后。*创建邀请码。* 邀请码是 `invite_codes` 里的一行，手工插入：`pnpm --filter @hereandthen/api exec wrangler d1 execute DB --env prod --remote --command "INSERT INTO invite_codes (code, max_uses, created_at) VALUES ('AB12CD34', 1, $(date +%s)000)"`（`code` 要写成规范化的形式：大写，不含空格、短横线和下划线）。`apps/api/scripts/create-invites.mjs` 可以批量生成：`node apps/api/scripts/create-invites.mjs --count 5 --max-uses 1 --expires-days 30 --note "给朋友" > invites.sql`，邀请码打印到标准错误，SQL 到标准输出，再用 `wrangler d1 execute DB --env prod --remote --file invites.sql` 执行（本地试用把 `--remote` 换成 `--local`）。*App。* `platform/auth/adapter.ts` 用 `better-auth/client` 的 `createAuthClient`（`basePath: '/auth'`，插件 `emailOTPClient` 和 `expoClient`，存储是 expo-secure-store），请求用客户端的 `$fetch`（额外字段 `intent`、`inviteCode`、`name` 不在客户端的类型里）。会话在 SecureStore 里有三处：`expoClient` 的 Cookie（客户端自己的调用，例如退出登录）；登录响应里的原始会话令牌（`hereandthen.auth.token`），`authHeaders()` 返回 `Authorization: Bearer <令牌>`，也就是 `requireUser` 读取的；以及用户 `{ userId, email, name }`（`hereandthen.auth.session`），所以 `getSession()` 只读手机，不访问网络，App 离线也能启动。为了让 `requestCode` 能在发信前校验邀请码，契约（`types.ts`）增加了可选的第三个参数 `signUp?: SignUpDetails`。`refreshAccount()` 先用保存的会话设置状态，再在后台请求 `GET /account/me`：返回 401 就退出（本地数据不动），名字或邮箱变了就更新；离线或出错保持原样。登录页（`/account/sign-in`，模态）第一步填邮箱（切到「用邀请码注册」时还要邀请码和昵称），第二步填 6 位验证码（数字键盘，粘贴时只取数字，满 6 位自动提交，60 秒后才能重发，可以换邮箱）；成功后在一个事务里 `claimUnowned`，然后 `setSession`、`finishSignInRequest(true)` 并关闭；任何其他方式离开页面都会 `finishSignInRequest(false)`。每个 `AuthErrorCode` 有对应的文案（含离线），邀请码在两步之间被用完时回到第一步。账号页（`/account`）显示邮箱、可编辑的拍摄者名、退出登录（确认框说明本机照片和数据保留、Cloud 同步停止）；未登录时给出登录入口。文案在 `account` 命名空间。已知限制：App 退出登录时如果没有网络，Worker 上的会话不会被撤销，只能等它 30 天后过期；同步引擎收到 401 时应当调用 `account-store` 的 `signOut()`。

**Cloud 同步与副本（#24）。** 全部接口在 `/cloud` 下，除 `PUT /cloud/blobs/:token` 外都经过 `requireUser`。

- *`POST /cloud/sync/push`*（`SyncPushRequest` → `SyncPushResponse`）：最多 `SYNC_PUSH_MAX_ROWS` 行（超出 `413`，不是对象或缺少数组 `400`）。每行用 `parseSyncPhotoRow` / `parseSyncPrivacyZoneRow` 校验（数字都有界：时间戳和 `takenAt` 在 ±8.64e15 内，`takenOffsetMin` 在 ±1440 内，宽高和字节数是非负安全整数，经纬度、朝向、半径在有效范围内；`make` / `model` 最长 256，`correctedPlaceName` 最长 512，区域名最长 80），id 只允许 `[A-Za-z0-9_-]{1,64}`（id 会进入 R2 对象键），不合格的行 `invalid`，`updatedAt`（或 `deletedAt`）超过服务端时钟 `SYNC_MAX_CLOCK_SKEW_MS` 的行 `clockSkew`。先处理隐私区域，有区域写入就重算该用户所有公开候选照片的 `pub_*`（这些列不在线上行里，所以不占 `server_seq`），再处理照片。归属：别人的 id 以 `invalid` 拒绝且不泄露内容；写入用 `ON CONFLICT DO UPDATE ... WHERE owner_id = 本人`。同一行与库中相同则直接 `accepted` 不写；否则 `lwwWinner`，库里的赢则 `stale` 并带回服务端的行，但收窄公开范围的行例外（见「同步模型」的推送一条：时钟偏差内接受并重新盖章；响应里它在 `accepted`，推送的设备靠随后的拉取拿到盖过章的行，App 的 `runSyncPass` 在推送过行之后一定会拉取）。写入 50 行一个 `db.batch`，每行 `bumpServerSeq` 加写入。副本字段由服务端裁定：`localOnly` 或已删除的行存为 `none`、质量和大小清空、`blob_key` 清空，并**先**删除 R2 对象再写库（写库失败时客户端重推）；服务端从没有的照片如果推来的是 `localOnly`/已删除，不创建行（元数据不离开设备），只清理可能残留的对象。客户端声称 `uploaded` 时只有对象确实在桶里才信（`HEAD`），否则存为 `pendingUpload`；库里已是 `uploaded` 时，推送不会把它降级（防止确认之前构造的推送覆盖确认）。
- *`POST /cloud/sync/pull`*（`{ cursor, limit? }`）：游标是十进制 `server_seq` 字符串，非法 `400`；默认页大小 `SYNC_PULL_DEFAULT_LIMIT`，上限 `SYNC_PULL_MAX_LIMIT`；照片和隐私区域合在一起按 `server_seq` 取一页，`hasMore` 为真时游标停在最后一行，否则移到读取时的最新号码（先读计数器再查行，所以不会跳过尚未可见的行）。
- *`POST /cloud/photos/:id/upload-url`*（`{ bytes, contentType? }`，默认 `image/jpeg`，只收 `image/*`，`bytes` 不超过 100 MiB）：行必须已推送、属于本人、不是仅本地（`404` / `409 not_cloud`）。配置了 `R2_*` 四个密钥时返回 R2 S3 API 的预签名 PUT（`src/cloud/presign.ts`，SigV4 查询串形式，WebCrypto 实现，只签 `host`，有效 15 分钟，用 AWS 文档的示例向量测试）；没有时（本地 `wrangler dev`、测试）返回 Worker 自己的 `PUT /cloud/blobs/:token`，令牌是 HMAC-SHA-256 签名的 `{用户, 对象键, 字节数, 类型, 过期时间}`，密钥不是 `BETTER_AUTH_SECRET` 本身，而是 `HMAC-SHA-256(BETTER_AUTH_SECRET, "hereandthen/blob-token/v1")`（用途隔离）；PUT 的 `Content-Length` 必须等于令牌里的字节数。写入前检查该行仍是本人的有效 Cloud 行（存在、属于令牌里的用户、未删除、不是仅本地），否则 `409 not_cloud` 且不写对象；流式写入 `PHOTOS`，写完大小不符则删除，写完再检查一次行，已不是有效 Cloud 行则删除对象并 `409 not_cloud`（防止晚到的上传把已经删除的副本重新建出来）。**已知后续：** 预签名 PUT 直接写 R2，Worker 看不到，所以行在 URL 签发之后变成仅本地 / 已删除、而 App 又不确认时，对象会成为孤儿（确认接口发现行已无效会删除对象，但从不确认的上传没有人清理）；预签名 URL 也不签 `Content-Length`，大小只在确认时检查。需要一个定期扫描（对象键对不上有效 Cloud 行、或长期没有 `uploaded` 的对象），M3 没有做。响应 `{ url, method: 'PUT', headers, expiresAt }`。
- *`POST /cloud/photos/:id/replica`*（`{ quality, bytes? }`）确认：`HEAD` 对象（没有 `409 not_uploaded`，大小为 0 或超限则删除 `422`，与 `bytes` 不符 `409 size_mismatch`），写 `replica_state = uploaded`、质量、`replica_bytes`、`blob_key`，重算 `pub_*`（已公开的照片此刻变为可见）并取新的 `server_seq`；`updated_at` 保持客户端写的值。这条 `UPDATE` 带 `AND server_seq = <读取时的值>`：期间有推送落库就不会被覆盖，确认从新的行重新读起（最多 3 次，仍冲突则 `409 conflict`）。行不存在（`404`）、已变成仅本地 / 已删除（`409 not_cloud`），或在确认过程中变成这样，都会删除对象。隐私区域写入后的 `pub_*` 重算同样带 `server_seq` 保护，输掉的行从新行重算（最多 3 轮，之后留给赢的那次写入）。响应 `{ photo: SyncPhotoRow }`。
- *App 同步引擎*（`features/cloud`，`AppShell` 里挂一个 `useCloudSync()`）：仅在 `useAccount` 已登录且 `appConfig.features.cloud` 为真时运行，按 `syncOwnerId` 区分账号（换账号重置 `syncPullCursor`、`syncPushedAt`）。每次先把 `owner_id` 为空的照片和区域归给当前账号（`claimUnownedForSync`，因为创建行的功能不写 `owner_id`），再推送、拉取，最后处理上传队列；同一时刻只有一个循环。推送按 `(updated_at, id)` 分页，隐私区域先于照片；`syncPushedAt` 只前进到已确定的行（`createPushProgress`）：不越过 `clockSkew` 的行、不越过本轮开始时刻、满页时不越过最后一行，所以推送期间的写入不会被跳过；`stale` 的行当作拉取到的行套用，其中的隐私区域也一样会调用 `enforcePrivacyZones`。拉取按游标分页，本机没有的照片忽略，区域插入或更新后调用 `enforcePrivacyZones`。触发：启动、登录、回到前台、本地 `photo_records` / `privacy_zones` 写入后 3 秒（防抖，用 expo-sqlite 的变更监听；这一轮不主动拉取，但 `runSyncPass` 在确实推送了行时也会拉取，因为服务端可能已有更新的行）、网络恢复（引擎启动时先读一次网络状态作为基准，所以启动后的第一次恢复也算；暂停在「无网络」或「仅在 Wi-Fi」的上传队列靠这个触发恢复，不轮询）、「仅在 Wi-Fi」开关改变、每 5 分钟；出错按 `syncBackoffMs`（5 秒起翻倍，上限 5 分钟，±20% 抖动）重试，`401` 不重试。
- *上传队列*：`replicaJobsQuery`（用 `replicaWorkSql` 命中部分索引）取 `pendingUpload` 的照片，一次一张，先看 `uploadGate`（无网络，或「仅在 Wi-Fi」开而当前不是 Wi-Fi，则暂停并写入 `useCloudStatus`），行的 `updated_at` 必须不大于 `syncPushedAt`（已推送）才请求上传地址。安卓上原图的 `content://` URI 由索引推出（相册 `content://media/<卷>/images/media/<id>`，文件夹为 `<授权树>/document/<文档 id>`），先复制到缓存；`original` 原样上传，`long2048` 用 expo-image-manipulator 缩到长边 2048 的 JPEG（索引里的尺寸按 EXIF 方向 5 到 8 对调；小于 2048 的不缩；结果仍超限时按实际尺寸再缩一次），再用 expo-file-system 的 `UploadTask` 以 `PUT` 上传，确认后 `markReplicaUploaded`。失败：原图不可用 / 服务端永久拒绝（`400`、`413`、`422`）直接 `failed`；其余为暂时失败（网络、`5xx`、存储地址返回 `403` 等），照片保持 `pendingUpload`，累加 `replica_attempts` 并按 `replicaRetryDelayMs`（30 秒起翻倍，上限 30 分钟，只在内存里）重试，无论失败多少次都不会变成 `failed`（一次长时间的故障不能让整个队列永久失败）；没有网络时不计次数。队列按 `(updated_at, id)` 顺序用游标往后读（`replicaJobsQuery` 的 `after`），等待重试或尚未推送的照片每轮只看一次。每次同步和每张照片之后都先检查引擎是否已停止、账号是否已变（`isCancelled`），退出登录后不会再为旧账号领取或推送任何东西。临时文件在每张照片之后清理。`failed` 的照片用 `retryReplica(ids?)` 重新排队（置回 `pendingUpload`、清错误和次数、`updated_at` 取当前时间）。
- *自动同步*：扫描结束时 `autoSyncNewPhotos(扫描开始时刻)`（`scan-store.ts` 里 `joinActiveTrip()` 旁一行）：开关 `cloudAutoSync` 为真且已登录时，把这次扫描新增的、原图可读的仅本地照片（UUIDv7 的 id 不早于扫描开始，所以只重新出现的旧照片不算）经 `changeStorage` 变成 Cloud 私人；从不自动公开。
- *状态*：`useCloudStatus()` 有 `active`、`syncing`、`uploading`、`pendingUploads`、`failedUploads`、`pendingDeletes`、`lastSyncAt`、`lastError`（短代码）、`pausedForWifi`、`offline`，不持久化。
- *未在设备上验证*：安卓 `content://` URI 的复制和上传、expo-image-manipulator 对 EXIF 方向的处理、R2 预签名 PUT 与真实桶的互通。

### 7.4 应用层约定（M4）

M4 分地基阶段和功能阶段。地基阶段（本节）定下共享契约：依赖、`packages/blog-schema`、一个本地迁移和一个 D1 迁移、纯规则、API 的 DTO 与路由挂载点、`apps/web` 骨架、App 的路由和交接。各功能（游记生成与编辑 #28、地点页 #29、他人的游记与互动 #30、Web 公开页 #31、公开照片详情 / 拍摄者主页 / 同机位对比 #32）在这些契约上实现，不再改这些共享文件。需要改共享契约时先改本文。

**M4 待定问题的决定。**

| # | 问题 | 决定 |
|---|---|---|
| 1 | 游记发布确认 | 独立页（原型 26，`/blog/[id]/publish`，#28），不复用照片的公开确认页（14）。选项仍是 `PublicOptions`（位置精度、时间精度、朝向、设备、展示尺寸），存在游记行上 |
| 2 | 公开内容的排序 | 最新在前：地点页的照片按拍摄时间，路线和游记按发布时间；不做热度排序 |
| 3 | 作者把自己的照片从地点页排除 | M4 不做；作者可以撤回那张照片 |
| 4 | 首版互动 | 收藏（地点和游记）、关注作者、复制路线、评论都做。评论是纯文本、不超过 500 字（`COMMENT_MAX_LENGTH`），评论作者和游记主人可以删除，不做审核（只有朋友）。除复制路线外都要账号，数据只在服务器（D1） |
| 5 | 路线与轨迹 | 公开路线不含 GPS 轨迹（M3 决定 11 不变）。游记的路线是它的「站」按顺序排成的列表：POI，或没有 POI 的事件质心（`provider = 'point'`）。落在作者隐私区域内的站被去掉。不是 POI 的站按游记的位置精度处理（约 500 m 时用 `approximateLocation`）。自定义地点（`provider = 'custom'`）以名称和近似位置出现，没有地点页 |
| 6 | 游记里的照片 | 发布游记按游记的选项公开它用到的照片，走同一个 `planStorageChange` / `changeStorage`（隐私区域内的照片被跳过，从公开版本里去掉）。游记的公开版本由服务器在提供时从存下的文档构建，只保留此刻公开可见的照片（和 M3 的提供时 DTO 同一思路），所以撤回一张照片会从所有游记里消失 |
| 7 | 地点页的实地照片 | 公开照片，位置精度为精确，位置来自原图 GPS（不是用户修正），拍摄时间已知，离 POI 不超过 150 m（`ON_SITE_RADIUS_M`）。约 500 m 的照片不进地点页；隐藏的设备信息仍然隐藏 |
| 8 | 时段与季节 | 时段由照片位置和时间的太阳高度决定（`solar.ts`）：低于 −6° 为夜晚，高于 +10° 为白天，之间按当地太阳正午之前或之后分为清晨和日落。**时段只用来给一张公开了分钟的照片贴标签（同机位条上的「秋 · 日落」），不做筛选**（决定 11）。同一季节：与现在同一个气象季节（按地点所在半球，同年份无关） |
| 9 | Web 公开页 | 独立的 Worker `apps/web`，Hono JSX 服务端渲染，没有客户端框架。通过服务绑定读 API Worker 的公开数据，公开规则只在一处执行；用 `blog-schema` 的 HTML 渲染器渲染游记。页面 `/b/:id`、`/p/:provider/:providerId`，带 Open Graph 标签；图片走 API 的公开图片路由 |
| 10 | 同机位对比 | 50 m 内（`SAME_SPOT_RADIUS_M`）、朝向相差不超过 20°（`SAME_SPOT_HEADING_TOLERANCE_DEG`）的公开照片，只比较位置精确、朝向已知的 |
| 11 | 不做时段筛选（产品决定，取代地基阶段的补充） | 清晨 / 白天 / 日落 / 夜晚不作为筛选条件，地点页和同机位都只留时间范围（地点页：最近 30 天 / 同一季节 / 全部；同机位：同一季节 / 全部）。原因：默认公开的时间精度是仅日期，多数公开照片没有分钟，时段筛选在默认设置下大多为空。时间精度默认仍是仅日期。筛选只读照片的公开时间（`FilterablePhoto` 是公开的 `takenAt`、`takenOffsetMin`、`takenDate`），不读存下的时间：「最近 30 天」和「同一季节」对仅日期的照片按公开的那一天判断（按天，不是按分钟，所以答案只在午夜变），否则轮询筛选就能反推出隐藏的分钟，这条规则保留。API 不再认 `slot` 参数，旧客户端带了也直接忽略（不是 400）。`SLOT_FILTER_NEEDS_MINUTE_TIME` 和 `PlacePhotoFilter.slot` 已删除；`timeOfDaySlot` 留着，只给单张照片的标签用 |
| 12 | 游记的同步 | 与照片一致：`localOnly` 不上传，Cloud 私人 / 公开上传；旅程 id 和事件 id 不上传；文档里的笔记 id 只留在作者自己的版本里，公开版本去掉；拉取只套用本机已有的游记（M3 决定 3）；服务器不为从没见过的 `localOnly` 游记建行 |
| 13 | 删除与撤回 | 游记软删除；设回仅本地或删除时，服务器见过它（`cloud_synced_at` 非空）就再推送一次，服务器据此删除副本；游记不再公开时，它的路线站和评论不再展示 |

**游记文档（`@hereandthen/blog-schema`）。** 纯 TypeScript，只依赖 `@hereandthen/core`；TipTap 节点规格在子入口 `@hereandthen/blog-schema/tiptap`，主入口不加载 TipTap。

- *模型*（`doc.ts`）：`doc → daySection+ → 块*`。`daySection` 的属性是 `day`（从 1 起）、`title`、`collapsed`；块有 `paragraph`、`heading`（3 或 4 级）、`photo`（`photoId`、`caption`）、`photoGrid`（`photoIds`，1 到 9 张）、`poiCard`（`provider` 为 `osm` \| `custom` \| `point`，`providerId`、`name`、`lat`、`lng`、`kind`、`onSite`）、`routeMap`（`day`，空为整个旅程）、`noteQuote`（`noteId`、`text`、`kind` 为 `voice` \| `text`、`time`、`offsetMin`、`place`、`lat`、`lng`；笔记 id、位置和精确时间是私有的，只为作者的编辑器保留）。文字有 `bold`、`italic`、`link`（只允许 `http(s)`）和 `hardBreak`。每个块和每个 `daySection` 都带 `genKey`（生成时的稳定键，用户自己插入的块为 null）和 `edited`（用户改过则为 true）。限制是 `BLOG_LIMITS`（整篇 512 KiB、100 天、每天 400 块、整篇 3000 块、每段 2 万字、全文 20 万字、引用的不同照片 300 张 `maxCitedPhotos`（服务器提供时同样只取这么多）等）。
- *`genKeys`*（`gen-keys.ts`）：生成器用的键，`d2`、`d2:summary`、`d2:poi:osm/node/123`、`d2:photo:<照片 id>`、`d2:grid:<首张照片 id>`、`d2:note:<笔记 id>`、`d2:route` / `route:all`；同一天内同一个东西第二次出现用 `withOccurrence(key, 2)`。键以天号开头，所以整篇内唯一。`builders.ts` 的 `paragraph`、`heading`、`photo`、`photoGrid`、`poiCard`、`routeMap`、`noteQuote`、`daySection`、`blogDoc` 构造规范化的节点，生成器和测试都用它们。生成的文档至少要有一个 `daySection`（空旅程也要有「第 1 天」）。
- *`validateDoc(json)`*：返回 `{ ok: true, doc }`（规范化：补全默认值，`attrs` 一定存在）或 `{ ok: false, error }`（带路径的第一个问题），从不抛出。未知的节点、标记和属性都是错误，不是被忽略；链接只允许 `http(s)`；检查大小和数量上限。从服务器、粘贴或旧版本来的 JSON 都必须先过它；App 写入的每一份文档（生成的、合并的、编辑器交来的）也先过它。`docLimitOf(error)` 把错误归到 `size` / `blocks` / `text` / `photos` / `days` / `other`，供界面说出撞到了哪个上限。
- *`mergeRegenerated(current, generated)`*（「重新生成不覆盖用户改过的内容」）：用户自己的块和 `edited` 的块原样保留并留在原位，哪怕新草稿里已经没有；没改过的生成块按 `genKey` 换成新版本，新草稿里没有了就删除；新草稿里多出的块放在它在新草稿中前一个块的后面（前面没有就放在当天开头）；天按 `genKey` 对应，用户自己的天保留，新草稿里没有的生成天只保留用户写的部分，新的天加进来，按天号排序（同号保持当前顺序）；天的 `collapsed` 保留当前的，标题在天被 `edited` 时保留当前的。不修改入参，重复合并同一份草稿结果不变。**它不知道**用户删掉了哪个生成块，所以删掉的块会在下次重新生成时回来；编辑器必须在用户对生成块做任何改动（包括移动）时把 `edited` 设为 true。
- *`toPublicDoc(doc, { visiblePhotoIds, zones, options })`*：公开版本，纯函数。去掉不公开可见的照片（相册只剩一张时变成 `photo`，一张不剩就删掉）；去掉落在隐私区域内的 `poiCard`（用精确位置判断）；`osm` 站保持原位置（那是地点自己的位置），`custom` 站一律取约 500 m 格子中心，`point` 站在 `options.location` 为 `approx500m` 时取格子中心；`noteQuote` 去掉 `noteId` 和位置，`options.time` 为 `date` 时去掉时间，为 `minute` 时截到分钟，在隐私区域内做的笔记、或地点名等于某个被去掉的隐私区域地点名的笔记，去掉地点名；生成的（`genKey` 非空且未 `edited`）天标题和段落若含被去掉的隐私区域地点名（生成器把地点名写进了「第 N 天 · 起点 → 终点」和当天的概述段），标题用当天剩下的公开站重建（保留「第 N 天 ·」这样的前缀，没有公开站就只剩前缀），段落整段去掉，所以也保护已经发布的游记；用户写的或改过的文字不动；`genKey`（可能含本机 id）清空、`edited` 清为 false、`collapsed` 清为 false。天保留（哪怕里面空了）。服务器在提供时用它，不存它的结果。
- *`findZoneMentions(doc, zones, title?)`*：用户自己的文字（用户写的或改过的标题、天标题、段落和小标题、图说、引用的随手记文字，加游记标题）里还提到哪些隐私区域内的地点名，每天每类一条 `{ where, day, names }`；发布页用它警告（我们不改写用户的文字）。`zonePlaceNames(doc, zones)` 给出这些地点名。
- *`extractStops(doc)`*：文档里 `poiCard` 的顺序列表 `BlogStop { ord, day, provider, providerId, name, lat, lng, kind, onSite }`，同一天里相邻重复的同一地点算一站。对公开版本调用就是公开路线，`blog_stops` 存的就是它。`hasPlacePage(stop)` 为 `provider === 'osm'`。`collectPhotoIds(doc)`、`collectNoteIds(doc)`、`plainTextExcerpt(doc, n)`（列表摘要和页面描述）。
- *`renderHtml(doc, ctx)`*：无依赖、无 DOM 的 JSON 到 HTML，输出 `<article class="hat-blog">`，类名以 `hat-` 开头（样式在 `apps/web/src/styles.ts`）。所有文字和属性都转义；`href` / `src` 只输出 `http(s)` 或同站路径，其他一律不输出（包括 `ctx` 给出的）；不认识的节点和标记跳过，不会抛出。`ctx`：`photoUrl(photoId, variant)`（null 表示照片不可用，该块不输出）、`placeHref`（`osm` 站的链接）、`routeMap({ day })`（返回图片地址或内联 `<svg>`，null 则不输出）、`formatTime`、`labels`。`renderRouteSvg(points)` 画一张站点连线的静态 SVG（无底图、无脚本）。`escapeHtml`、`safeUrl` 也导出。
- *TipTap 节点规格*（`tiptap.ts`）：`blogExtensions()` 返回只含 Schema 的扩展列表（文档、`daySection`、段落、标题、加粗、斜体、链接、换行和五个自定义块），不含历史、光标等编辑行为，也不含会在文档末尾加段落的 `trailingNode`（文档的子节点是天）；编辑器自己在后面加。`genKey` 和 `edited` 在拆分块时不保留（拆出来的是用户自己的块）。React 节点视图属于 #28。`test/tiptap.test.ts` 核对这套 Schema 与 `validateDoc`、`BlogDoc` 三者一致。

**纯规则（`@hereandthen/core`）。**

| 模块 | 内容 |
|---|---|
| `solar.ts` | `solarPosition(point, atMs)`（高度、方位、时角、赤纬；精度约 0.02°，不含大气折射）、`timeOfDaySlot(point, atMs)` → `TimeSlot`（`TIME_SLOTS` = `dawn` \| `day` \| `sunset` \| `night`）、`seasonOf(lat, atMs, offsetMin?)` → `Season`（气象季节，南半球反过来，赤道算北半球） |
| `place-photos.ts` | `ON_SITE_RADIUS_M`、`isOnSitePhoto(photo, poi)`、`isPositionCorrected(row)`；筛选 `PlaceRange`（`recent30d` \| `season` \| `all`）、`PlacePhotoFilter`、`matchesPlaceFilter(photo, place, filter, nowMs)`（`FilterablePhoto` 只含公开的时间，仅日期的照片按天判断）、`SLOT_FILTER_NEEDS_MINUTE_TIME`（决定 11）；`placeHeadings(headings)`（8 个扇区的计数、未知数、最多的扇区） |
| `place-view.ts` | `pickPlaceName(names, 语言或语言标签列表, fallback)` 和 `acceptedLanguages(Accept-Language)`：服务器和 App 里所有地点名称的唯一选法。顺序固定：请求的语言依次（完全相同的标签，再同语言的其他标签，按标签字典序取第一个），然后 `en`、`zh-Hans`、`ja`，最后字典序第一个标签；空白名称跳过，标签不分大小写，所以同样的名称永远得到同样的结果 |
| `same-spot.ts` | `SAME_SPOT_RADIUS_M`、`SAME_SPOT_HEADING_TOLERANCE_DEG`、`headingDifferenceDeg`、`canCompareSameSpot`、`isSameSpot(base, other)`、`sameSpotBox(base)`（数据库预筛的范围） |
| `public-blog-api.ts` | 路径构造（`publicBlogPath`、`publicPlacePath` 等）、分页（`PageQuery`、`parsePageQuery`、`encodePageCursor` / `decodePageCursor`）、`PUBLIC_BLOG_PHOTOS_MAX`（300）和 `BLOGS_PAGE_MAX_LIMIT`（20）、地点引用（`parsePlaceRef`、`placeTarget` / `parsePlaceTarget`）、各端点的 DTO 和查询解析（见下表）、社交请求体解析（`parseFavoriteBody`、`parseFollowBody`、`parseCommentBody`） |
| `sync-protocol.ts`（扩展） | `clampPublishedAt(publishedAt, 服务器时间)`（游记的发布时间最多超前服务器时钟 `SYNC_MAX_CLOCK_SKEW_MS`）、`SyncBlogRow`、`BlogTripSummary`、`SyncBlogDoc`、`parseSyncBlogRow`、`SYNC_BLOG_DOC_MAX_BYTES`、`SYNC_PUSH_MAX_BLOGS`（5）；`SyncPushRequest.blogs?`、`SyncPushResponse.accepted.blogs?` / `rejected.blogs?`、`SyncPullResponse.blogs?` 都是可选字段，不改 M3 的行为 |

**本地数据（迁移 `0005_m4_blogs`）。** 表见第 3.2 节。`packages/db` 的 `blogs.ts`：读 `blogByIdQuery`、`blogsOfTripQuery`（不含文档）、`blogCountForTripQuery`；写 `upsertBlogQuery`（新建或保存文档，不碰存储状态）、`setBlogStorageQuery`（存储状态和公开选项，`published_at` 只在由非公开变为公开时设置）、`deleteBlogQuery`（软删除）；同步 `toSyncBlogRow`、`blogsToPushQuery`（Cloud 游记，加服务器见过的已改回仅本地或已删除的）、`claimUnownedBlogs`、`markBlogsPushed`（只标记推送时的那个版本）、`applyRemoteBlogs`（只套用本机已有的游记，`lwwWinner`）。`doc` 是 JSON，读出后用 `validateDoc` 再用；列表查询不选 `doc`。

**D1 表（迁移 `0001_m4_blogs`，`apps/api/src/db/schema.ts`）。**

| 表 | 内容 |
|---|---|
| `blogs` | `owner_id` 加 `SyncBlogRow` 的全部字段（`trip_summary`、`doc` 为 JSON 文本），加 `server_seq`，加预过滤列 `pub_visible`、`pub_min_lat` / `pub_min_lng` / `pub_max_lat` / `pub_max_lng`（公开站点的外接框，没有站点为空）、`pub_published_at`。索引 `(owner_id, server_seq)` 拉取、`(pub_visible, pub_published_at)` 最新列表、`(pub_visible, pub_min_lat, pub_max_lat)` 视野候选、`(owner_id, pub_visible, pub_published_at)` 作者主页。和 `cloud_photos` 一样，`id` 是主键，写入必须带「冲突时只有同一 `owner_id` 才允许更新」的条件。`pub_*` 和 `blog_stops` 只是预过滤，在游记、作者的隐私区域变化时重算；公开接口提供时仍用 `toPublicDoc` 重新构建 |
| `blog_stops` | `(blog_id, ord)` 为主键：`day`、`provider`、`provider_id`、`name`、`lat`、`lng`、`kind`、`on_site`。公开游记的公开路线（`extractStops(toPublicDoc(...))`），不公开的游记没有行；索引 `(provider, provider_id)` 服务地点页的「经过这里的路线」 |
| `favorites` | `(user_id, kind, target)` 为主键，`kind` 为 `place` \| `blog`，`target` 是游记 id 或 `placeTarget`（`osm:node/123`），`created_at`；索引 `(kind, target)` 数收藏、`(user_id, created_at)` 列表 |
| `follows` | `(follower_id, followee_id)` 为主键，`created_at`；索引 `followee_id` |
| `comments` | `id`、`blog_id`、`author_id`、`body`、`created_at`、`deleted_at`（软删除）；索引 `(blog_id, created_at)` |
| `places` | `(provider, provider_id)` 为主键：`names`（JSON，语言到名称）、`lat`、`lng`、`kind`、`subtitle`、`updated_at`；索引 `(lat, lng)`。地点页读标题和位置、找附近的地点。缓存不是权威数据，也不能被作者改写：POI 代理（`apps/api/src/poi/places-cache.ts`）是唯一会更新已有行的来源，Photon 每次真正被问到（KV 未命中，所以每个格子每周至多一次）就把结果的名称（每种语言）、位置、类型、副标题 upsert 进来（批量，最多 12 行一条语句）；游记同步只给没有行、且 id 通过 `parsePlaceRef` 的 `osm` 站加一行提示（名称放在 `und` 下，来自卡片），永远不改已有的行，POI 代理的下一次结果会替换这样的提示行。没有行的地点，App 用 `lat` / `lng` / `name` 提示渲染（Worker 的地点接口仍接受提示，Web 页不转发，见 #31） |

用户被删除时，他的游记、收藏、关注、评论都级联删除；游记被删除时它的站点和评论级联删除。

**API 契约。** DTO 和解析函数都在 `@hereandthen/core` 的 `public-blog-api.ts`。公开接口不需要登录；带 `Authorization: Bearer` 时 `viewer` 才有内容（中间件 `optionalUser`，`c.get('viewer')`，永远不回 401）。公开接口不能返回用户的邮箱（`AuthUser` 里有）。

| 端点 | 登录 | 请求 → 响应 | 实现 |
|---|---|---|---|
| `GET /public/blogs?bbox=&authorId=&limit=&cursor=` | 可选 | `parsePublicBlogsQuery` → `PublicBlogsResponse`（`PublicBlogSummaryDto` 带 `stops`，即路线标签的数据） | #30，`apps/api/src/public/blogs.ts` |
| `GET /public/blogs/:id` | 可选 | → `PublicBlogDto`（公开版本的 `doc`、文档用到的 `PublicPhotoDto[]`、`viewer`） | #30 |
| `GET /public/blogs/:id/comments?limit=&cursor=` | 可选 | → `PublicCommentsResponse` | #30 |
| `GET /public/places/:provider/:providerId?range=&lat=&lng=&name=&limit=&cursor=` | 可选 | `parsePlaceRef`、`parsePublicPlaceQuery` → `PublicPlaceDto`（地点、数量、照片、朝向分布、经过的路线、附近地点、收藏数） | #29，`public/places.ts` |
| `GET /public/users/:id?limit=&cursor=` | 可选 | → `PublicUserDto`（`limit` 默认 60、最多 200，只分页照片） | #32，`public/users.ts` |
| `GET /public/photos/:id` | 可选 | → `PublicPhotoDetailDto`（照片不公开答 404；`viewer` 在带 `Authorization: Bearer` 时才有） | #32，`public/photo-detail.ts` |
| `GET /public/photos/:id/same-spot?limit=&cursor=` | 无 | → `PublicSameSpotResponse`（`limit` 默认 60、最多 200） | #32，`public/photo-detail.ts` |
| `POST /social/favorites`、`GET /social/favorites` | 必须 | `FavoriteBody`（`favorited` 为目标状态，重复发送不变）→ `FavoriteResponse`；`FavoritesResponse` | #30，`apps/api/src/social/routes.ts` |
| `POST /social/follows`、`GET /social/follows` | 必须 | `FollowBody` → `FollowResponse`；`FollowsResponse` | #30 |
| `POST /social/comments`、`DELETE /social/comments/:id` | 必须 | `CommentBody` → `PublicCommentDto`；评论作者和游记主人可以删 | #30 |
| `POST /cloud/sync/push`、`/pull` 增加 `blogs` | 必须 | `SyncPushRequest.blogs` 等；推送时用 `parseSyncBlogRow` 加 `validateDoc`，写入后重算 `pub_*`、`blog_stops`，并给缺行的 `osm` 站加 `places` 提示行；`publishedAt` 截到服务器时间加时钟偏差；拉取按 `server_seq` 与照片、区域合并分页 | #28，`apps/api/src/cloud/sync.ts` |

公开接口的共同规则：游记不公开、被删除、作者不存在都答同一个 404；游记和地点页的列表最新在前；分页游标是不透明字符串（`nextCursor`），用 `encodePageCursor(时间, id)` 生成。`/public/places/:provider/:providerId` 的 `providerId` 含斜杠（`node/123`），路径里作为一段百分号编码（`node%2F123`，`publicPlacePath` 构造），Hono 匹配为一个参数并解码（`apps/web` 的测试覆盖）。路由挂载点已经建好（`apps/api/src/public/routes.ts` 挂载 `blogs.ts`、`places.ts`、`users.ts`、`photo-detail.ts` 里的空路由，`src/index.ts` 挂载 `social/routes.ts`），功能只在自己的文件里加路由，不再改挂载。

**公开接口的工作量上限和限流缺口。** 匿名请求做的工作有上限：一篇游记最多查 `PUBLIC_BLOG_PHOTOS_MAX`（300）张不同的照片（封面优先，其后按文档顺序，超出的当作不公开；`validateDoc` 也应限制到同一个数），一页的照片行用一次 D1 `batch` 读出；游记列表一页最多 `BLOGS_PAGE_MAX_LIMIT`（20）篇，每篇都要解析和构建文档；地点页最多读 3000 个候选、同机位 1000 个、照片列表一页最多 200 张。**没有限流**：`/public/**` 的 GET 没有按 IP 或按用户的速率限制，只靠 30 到 60 秒的 `Cache-Control`（对带 `Authorization` 的请求无效）和上面的上限，所以匿名访问者可以不停地请求；`/poi` 只限制 Worker 对 Photon 的外呼，不限制访问者；`/social` 里只有评论有限速，收藏有总数上限（每人 1000），关注没有。上线前要在 Cloudflare 里给 `/public/**`、`/poi/**` 和 `/social/**` 配速率限制规则，这不是代码能补的缺口。

**`apps/web`（Web 公开页）。** 一个 Worker：`wrangler.jsonc` 有 `dev`（`hereandthen-web-dev`）和 `prod` 两个环境，服务绑定 `API` 指向 `hereandthen-api-dev` / `hereandthen-api-prod`（先部署 API 再部署 Web），不写任何资源 id；变量 `ENVIRONMENT`、可选的 `PUBLIC_BASE_URL`（Worker 有域名后设置，用于 canonical 和 Open Graph 的绝对地址）和 `API_PUBLIC_URL`（第 7.4 节末尾「Web 公开页（#31）」）。`src/index.tsx` 是 Hono 应用：`/`、`/health`、`/b/:id`、`/p/:provider/:providerId` 和统一的 404 页（页面见「Web 公开页（#31）」）；`src/layout.tsx` 的 `Layout` 输出 `lang`、viewport、标题、描述、canonical、Open Graph 与 Twitter 卡片标签、内联样式和页头，`renderPage` 加上 `<!DOCTYPE html>`；`src/styles.ts` 是内联 CSS（颜色取自 App 的设计变量）和 `hat-*` 游记样式；`src/api.ts` 的 `apiGet(env, path, { acceptLanguage })` 是读 API 的唯一入口（失败抛 `ApiError`）；`src/lang.ts` 按 `Accept-Language` 选 `en` / `zh-Hans` / `ja`。页面只在服务端渲染，不发客户端脚本，图片走 API 的 `/public/photos/:id/image`。测试用 `@cloudflare/vitest-plugin`，`vitest.config.ts` 把 `API` 服务绑定指向 `test/mock-api.ts`（页面要调用的端点加在那里）。`wrangler deploy --dry-run --env dev` 已验证能打包（约 156 KiB）。

**App 契约。**

| 路由 | 文件 | 所属功能 | 参数 |
|---|---|---|---|
| `/blog/[id]` | `app/blog/[id]/index.tsx` | 游记 #28（20） | `id`：游记 id，或 `new` 加 `tripId` |
| `/blog/[id]/publish`（模态） | `app/blog/[id]/publish.tsx` | 游记 #28（26） | `id` |
| `/me/s3` | `app/(tabs)/me/s3.tsx` | 游记 #28（S3 工具） | 无 |
| `/place/[provider]/[providerId]` | `app/place/[provider]/[providerId].tsx` | 地点 #29（21） | `provider`、`providerId`；可选 `lat`、`lng`、`name`（首次渲染的提示） |
| `/public/blog/[id]` | `app/public/blog/[id].tsx` | 他人的游记 #30（22） | `id` |
| `/public/photo/[id]` | `app/public/photo/[id]/index.tsx` | 公开照片 #32（23） | `id` |
| `/public/photo/[id]/same-spot` | `app/public/photo/[id]/same-spot.tsx` | 公开照片 #32（25） | `id`：基准照片 |
| `/public/user/[id]` | `app/public/user/[id].tsx` | 公开照片 #32（24） | `id`：拍摄者 |

页面文件最初是占位（`Placeholder`），现在都已由所属功能实现；`app/_layout.tsx` 已登记全部 `Stack.Screen`（在引导门之内，发布页是模态）。`routes.ts` 增加 `routes.blog`、`newBlog`、`blogPublish`、`place`、`publicBlog`、`publicPhoto`、`publicUser`、`sameSpot`、`benchmarkS3` 和 `parseBlogParams`、`parseBlogPublishParams`、`parsePlaceParams`（`provider` 和 `providerId` 经 `parsePlaceRef` 校验，仍带百分号编码的 id 会先解码；expo-router 对动态段做 `encodeURIComponent`，真机上带斜杠的 id 能否来回未验证）、`parsePublicBlogParams`、`parsePublicPhotoParams`、`parsePublicUserParams`。旅程详情的「生成游记」入口（`TripDetailScreen` 里置灰的按钮）不是一行路由改动，留给 #28。

**计划去的地方的交接。** 「复制路线」（他人的游记）和「加入旅程计划」（地点页）都进入 `/trips/new`。地点不放进 URL：`navigation/planned-places-handoff.ts` 的 `putPlannedPlaces(places)` 返回 `requestId`，传给 `routes.newTrip({ plannedRequestId })`；开始旅程页用 `peekPlannedPlaces(params.plannedRequestId)` 读，用完 `dropPlannedPlaces`（`takePlannedPlaces` 取走）。`PlannedPlaceDraft` 是 `{ name, provider, providerId, lat, lng, kind? }`（公开的站点和地点页都能转成它）；只传名称和位置，不复制作者的照片和文字。`parseNewTripParams` 增加了 `plannedRequestId`（可加，不改原有字段）；开始旅程页怎么用它（为 `osm` 草稿写 `pois` 并填 `poiId`，`custom` 和 `point` 变成只有名称的计划）属于 #30。内存存储，最多保留 4 份，应用被杀后丢失（表单当作没有）。

**Web 分享链接。** 游记和地点的分享链接指向 `apps/web`：路径用 `@hereandthen/core` 的 `webBlogPath(id)`（`/b/:id`）和 `webPlacePath(provider, providerId)`（`/p/:provider/:providerId`，`providerId` 编码为一段），App 用 `platform/app-config.ts` 的 `webUrl(path)` 拼成完整地址。Web 的地址来自构建变量 `EXPO_PUBLIC_WEB_BASE_URL`（`appConfig.webBaseUrl`，没有默认值，Web Worker 部署后在 EAS 构建配置里设置）；没有配置时 `webUrl` 返回 `null`，分享按钮只分享文字或不显示。

`features/public-content/` 是读 M4 接口的共用客户端：`getContent(path, { signal, auth })`（`auth: 'optional'` 时已登录就带会话）、`postContent`、`deleteContent`，失败抛 `ContentApiError`（`kind`：`notConfigured`、`offline`、`timeout`、`aborted`、`notFound`、`unauthorized`、`server`、`badResponse`，加 `status`）；图片地址用 `features/explore` 的 `publicImageUrl`。

**各功能改哪些文件。** 共享文件（上面各项）已经建好；每个功能只改自己的：#28：`apps/mobile/src/features/blog/`、`app/blog/**`、`app/(tabs)/me/s3.tsx`（另在 `SourcesScreen` 加 S3 入口、在 `TripDetailScreen` 接上「生成游记」）、`features/cloud` 里游记的推送和拉取、`apps/api/src/cloud/sync.ts`（游记的推送和拉取，及 `src/blogs/` 里重算 `pub_*`、`blog_stops`、`places` 的代码）、`packages/blog-schema/src/generate*.ts`、`packages/db/src/blog-*.ts`、i18n 命名空间 `blog`（另有两处共享文件的加法式改动：`packages/db/src/index.ts` 多导出两个文件，`apps/mobile/package.json` 多一个工作区依赖 `@hereandthen/blog-schema`）；#29：`public/places.ts` 和 `public/place-*.ts`、`features/place/`、命名空间 `place`（另加 `packages/core/src/place-view.ts`）；#30：`public/blogs.ts`、`social/routes.ts`、`features/public-blog/`、地图公开层的路线和游记标签（`features/explore`）、`NewTripScreen` 读 `plannedRequestId`、命名空间 `publicBlog`；#31：`apps/web/src/**`；#32：`public/users.ts`、`public/photo-detail.ts`、`features/public-photo/`、命名空间 `publicPhoto`。新的 i18n 命名空间只需新增三个文件（见第 7.1 节），不用改共享列表。

**地点页（#29）。** 端点 `GET /public/places/osm/:providerId`（`apps/api/src/public/places.ts`，`getPlacePage(db, args)` 导出供测试），页面是原型 21（`features/place/`，`routes.place`）。
- *地点*（`place-info.ts`）：标题、位置、类型、副标题取 `places` 缓存；没有缓存行时用请求的 `lat` / `lng` / `name` 提示渲染这一次响应（不写库，提示不可信），没有提示答 404；有缓存行时忽略提示。没有名称时 `name` 为空串，由客户端写「未命名地点」。`custom` 地点、格式不对的 id 和未知地点都答 404；查询参数或游标不对答 400。`name` 按 `Accept-Language` 的标签列表取（`pickPlaceName(names, acceptedLanguages(header))`，在 `@hereandthen/core` 的 `place-view.ts`；地点页、附近、照片详情的实地地点和收藏列表用的是同一个函数，顺序见上面的核心规则表，App 按界面语言再取一次）。
- *实地照片*（`place-photos.ts`）：先用 `pub_*` 预过滤取候选（`pub_visible`、不是约 500 m、有 `pub_taken_date`、落在地点外 175 m 的框内，最新在前，最多 3000 张，超过的只算最新的），再对每张用 `publicFieldsOf` 按存下的列和作者此刻的隐私区域重新推导，最后 `isOnSitePhoto`（精确位置、原图 GPS、已存的拍摄时间非空、150 m 内；用户修正过位置的、约 500 m 的、没有拍摄时间的都不算）。`pub_*` 过期（撤回、改成 500 m、加了隐私区域、修正了位置）不会让照片露出来。筛选用 `matchesPlaceFilter`，只读照片的公开时间（公开到分钟的看那一分钟，「仅日期」的只看公开的那一天并按天判断：能出现在最近 30 天和同一季节里，答案只在午夜变，决定 11）。没有时段筛选，请求里多余的 `slot` 参数被忽略。排序键是公开可见的时间：公开到分钟的用照片当地的时分，仅日期的用当地那天的零点，同一天的仅日期照片按 id 排，所以不会泄露当天的先后；游标是 `encodePageCursor(排序键, id)`。`counts.photos` / `photographers` 是通过筛选的数量，`allPhotos` 是筛选前的；`headings` 是通过筛选、公开了朝向的照片的 8 扇区分布（`placeHeadings`）。App 的「最近一张」取第一页第一张的公开时间，DTO 没有单独的字段。
- *经过这里的路线*（`place-blogs.ts`）：`blog_stops` 中 `osm` 加该 id 的行连到 `blogs`，再用游记行自己的列复核（`pub_visible`、`cloudPublic`、未删除），最新发布在前，每篇游记一条，最多 `PLACE_ROUTES_MAX`；作者的隐私区域盖住这个地点的游记去掉；封面照片此刻不公开就不发 `coverPhotoId`。`dayCount` 取行程摘要的起止（按行程的偏移算日历日），没有就取该游记公开站点的最大天号；`stopCount` 是该游记的公开站点数。
- *附近*（`place-nearby.ts`）：`places` 缓存里 `osm` 的、`PLACE_NEARBY_RADIUS_M` 内的其他地点，最近的 30 个各数一次实地照片，只列数量大于 0 的，最近在前，最多 `PLACE_NEARBY_MAX`。候选行在 SQL 里先按到本地点的平面距离排序再取 300 行（`ORDER BY` 在 `LIMIT` 之前，密集区域不会把最近的挤掉），id 不通过 `parsePlaceRef` 的行不进列表。数量是近似：SQL 里用 `pub_*` 和存下的列（精确、未修正、拍摄时间非空、平面距离 150 m）数，**不做**服务时的隐私区域复核（`pub_*` 在照片或区域变化时重算，只会有短暂差异）。
- *收藏*：`favoriteCount` 是 `favorites` 里 `place` 加 `osm:<id>` 的行数；`viewer.favorited` 只在带有效令牌时有（坏令牌当作未登录，不答 401）。没有令牌时 `Cache-Control: public, max-age=30`，有令牌时 `private, no-cache`。
- *App*：默认筛选是「全部」（`DEFAULT_PLACE_FILTER`；原型默认选中「最近 30 天」，但多数地点最近 30 天没有照片，会打开空页），范围改变时重新取第一页；每页 30 张，滚动到底自动加载前 3 页，之后出现「显示更多照片」按钮（页尾是路线和附近，自动加载会把它们推走）。收藏先请求登录（`requestSignIn('account')`），再乐观更新，失败回滚并提示；收藏状态读最近一次任意筛选的答案（`latest`），所以改筛选重新载入时不会闪。「加入旅程计划」把这个地点交给 `putPlannedPlaces` 后进入 `routes.newTrip({ plannedRequestId })`；分享用 `webUrl(webPlacePath(...))`，没有 Web 地址时不显示。朝向图是 8 个扇形（`headingFanLengths`，最多的扇区为 1）加一句说明（`headingCaption`：某扇区占一半以上是「多数照片朝西拍」，否则「朝西拍的最多」）。纯函数（`place-view.ts`）有测试：`pickPlaceName`、`headingFanLengths`、`headingCaption`、`placePhotoDate`、`latestStamp`、`appendNewPhotos`、`formatPlaceDistance`；服务端规则的测试在 `apps/api/test/public-places*.test.ts`。

**Web 公开页（#31）。** 全部在 `apps/web/src/`，不改共享包。

- *路由*：`/b/:id` 读 `GET /public/blogs/:id`，先用 `validateDoc` 检查文档，再渲染：封面（`display` 图）、标题、作者、日期和区域、统计（天数、公里、站、照片）、由公开站点 `renderRouteSvg` 画的内联路线图和站点列表、正文 `renderHtml(doc, ctx)`（`ctx`：照片地址是 API 公开图片路由的绝对地址，且只给 `photos` 里列出的照片；`osm` 站链到 `/p/osm/<编码后的 id>`，`custom` 和 `point` 站没有链接；`routeMap` 块按天过滤站点；笔记时间按存下的偏移显示当地时间，没有偏移就不显示）。`/p/:provider/:providerId` 读 `GET /public/places/...`：标题和类型、统计、朝向分布（`heading-svg.ts` 画 8 个扇区的内联 SVG，样式用类名，所以跟随深色主题）、实地照片网格（`thumb`，`loading="lazy"`）、经过的路线（链到 `/b/:id`）、附近的地点。`range`、`limit`、`cursor` 经 `parsePublicPlaceQuery` 校验后转给 API（不合法的查询忽略，按默认显示）；链接里的 `lat` / `lng` / `name` 提示**不转发**，筛选链接也不带，因为 API 对没有缓存的地点会用提示渲染，任何人都能借此让标题、描述和 Open Graph 卡片写上任意文字：API 没有缓存的地点就是 404 页，缓存里没有名称的地点标题是「未命名地点」；时间范围是普通链接，下一页是 `rel="next"` 链接（带 `cursor` 的页面 `noindex`）。页面只渲染 API 给的内容：隐藏的设备信息不显示（有 `device` 才显示），近似位置的照片 API 不会给。
- *变量*：`API_PUBLIC_URL`（`wrangler.jsonc` 每个环境各一，现在为空）是 API Worker 的公开地址。图片由访问者的浏览器直接向它请求（服务绑定只在 Worker 之间可用），所以必须是公网可达的 `http(s)` 地址；只取其 origin。它也是 CSP 允许的唯一图片来源。空值时页面照常渲染但没有照片和 `og:image`。API 有域名后在 `wrangler.jsonc` 里填（空值会在部署时覆盖只在控制台里设置的值）。`PUBLIC_BASE_URL` 同前，用于 canonical、`og:url`。
- *语言和元数据*：`lang` 由 `Accept-Language` 决定（`zh-Hans` / `en` / `ja`，字符串在 `lang.ts`），同一个头也转给 API，地点名按它返回；所有响应带 `Vary: Accept-Language`。`og:title`、`og:description`（游记用摘要，没有摘要用「某某的游记」；地点用名称和实地照片数）、`og:image`（游记封面，没有封面用第一张照片，地点用第一张照片，都是 `display` 图）、Twitter 卡片、`<link rel="canonical">`（不带查询参数）。深色模式用 `prefers-color-scheme`，没有任何客户端脚本。页尾的「在 App 中打开」是 `hereandthen://public/blog/<id>` / `hereandthen://place/osm/<编码后的 id>` 深链接，还没有应用商店链接。
- *错误*：API 答 404（也包括 400）或 id 不合法 → 404 页（和被撤回的内容无法区分）；API 失败、返回不是 JSON 或文档不合法、渲染时抛出 → 502 页（`onError`），不泄漏细节。
- *缓存*：页面 `Cache-Control: public, max-age=60`，404 页 30 秒，502 和 `/health` 为 `no-store`。图片是 600 秒（第 7.3 节），所以撤回的内容页面一分钟内消失，已缓存的图片最多再存活十分钟。
- *安全头*（`security.ts`，所有响应）：`Content-Security-Policy: default-src 'none'; script-src 'none'; style-src 'sha256-<内联样式的哈希>'; img-src 'self' <API 的 origin>; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`（样式按内容哈希放行，不用 `unsafe-inline`，所以页面里不能有 `style=` 属性，用类名）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: DENY`、`Permissions-Policy`。
- *转义*：用户提供的文字只走两条路，Hono JSX（转义所有值）或 `renderHtml` 的输出（转义所有文字和属性，只输出 `http(s)` 和同站路径）；`raw()` 只用于 `renderHtml` 的输出和生成的 SVG（路线图、朝向图，只含数字和转义后的文字）。
- *测试*：`test/mock-api.ts` 按 id 返回 `test/fixtures.ts` 里的 DTO（正常、含 XSS 文字、无封面、文档不合法、404、500、非 JSON）；覆盖两种页面的内容、Open Graph、404 / 502、转义、CSP（含样式哈希与页面内容一致）、语言协商、`node%2F123` 编码和查询转发。真实 API 和真机浏览器上的图片加载（跨域 `<img>`、CSP）未验证。

**公开照片详情、拍摄者主页与同机位对比（#32）。** 三个端点都从提供时的公开值生成：`visibility.ts` 的 `publicFieldsOf`（存下的列加作者当前的隐私区域），`pub_*` 列只找候选，所以精确坐标、被隐藏的朝向和设备、用户修正前的 GPS 都不会出现在响应里（测试逐项核对）。代码在 `public/photo-detail-dto.ts`（列、`toPublicPhoto`、按拍摄日倒序的游标）、`photo-detail-places.ts`（实地地点、按 `Accept-Language` 选名称）、`same-spot-query.ts`、`user-blogs.ts`（拍摄者的公开游记和「哪些游记用了这张照片」）、`user-profile.ts`。

- *`GET /public/photos/:id`*：不公开、已删除、在隐私区域内、没有副本，都答同一个 404（`{"error":"not_found"}`），没有任何细节。实地地点是离照片最近、不超过 150 m 的 `places` 里的 `osm` 地点（`isOnSitePhoto`：位置精确、来自原图 GPS、有拍摄时间；没有名称的缓存行不算）。`sameSpot.comparable` 是 `canCompareSameSpot` 作用在公开值上，`count` 是匹配数。`blogs` 只在照片拥有者自己的公开游记里找（先用文本匹配缩小候选，至多比显示的多读 5 篇，再用同一个构建器得到的公开文档确认）。契约增加了两个可选字段：`viewer`（`following`、`isSelf`，未登录为 `null`）和 `photographerPhotoCount`。
- *`GET /public/users/:id`*：不存在的 id 答 404；存在但没有公开内容（或全部撤回）答一个有效的空主页（计数为 0），不是 404，因为原型有对应的空状态，而它只显示昵称。只选 `id` 和 `name`，从不返回邮箱。照片最新在前（拍摄日，再按 id；没有日期的在最后），游标是 `encodePageCursor(日序号, id)`；`blogs` 只在第一页（没有 `cursor`）有，最多 20 篇，其后的页答 `[]`（更多用 `GET /public/blogs?authorId=`）；计数里的照片数和游记数是 `pub_visible` 预过滤的数，扣掉本页提供时检查丢掉的行。契约增加了可选字段 `onSitePhotoIds`（本页哪些照片是实地照片，格子上的「实地」标签）。游记摘要（封面、站、照片数、起点终点名、摘要、收藏数、评论数）和 #30 的列表是同一份代码（`public/blogs.ts` 的 `summarizeBlogs`，`user-blogs.ts` 只是调用它），所以起点终点名来自公开路线而不是 `trip_summary`，封面、可见照片、`publishedAt` 的退路和同一时间的排序（发布时间、再 id 倒序）都和列表一致；封面不再公开时用文档里第一张公开的照片。
- *`GET /public/photos/:id/same-spot`*：在 `sameSpotBox` 内用 `pub_*`（可见、位置精确、有朝向）取至多 1000 个候选，重新生成公开值后用 `isSameSpot`（50 m、±20°）筛选，排除基准照片自己，最新在前；其他拍摄者的照片和作者自己别的时候拍的都算。基准照片位置约 500 m 或朝向被隐藏时 `photos` 为空、`total` 为 0。响应没有按季节筛选的参数：季节只依赖公开值，所以筛选在手机上对整份匹配列表做（`public-photo.ts` 的 `sameSpotView`、`matchesSameSpotFilter`；匹配最多 200 张一页、App 读 4 页）。
- *App*（`features/public-photo/`）：23 沿用原型的版式和文案；原型里的照片标题没有数据，实地照片用地点名，否则用「{拍摄者} 的照片」；设备只有厂商、型号和焦距（没有光圈、快门、ISO，也没有等效焦距）；位置小地图用 `PhotoMap`，不可拖动，精确位置是点加朝向扇形，约 500 m 是一个圆（实线，地图组件没有虚线）加「约 500 m」标签；原型的「在公开地图中查看」没有做（地图页不接受位置参数）；**照片不能收藏**（`FAVORITE_KINDS` 只有地点和游记），所以 23 没有收藏按钮，只有分享。照片没有 Web 页面，分享的是一句话加 App 自己的链接（`expo-linking` 的 `createURL`，装了 App 的人点开进入这张照片），不是网页地址。24 的头像是昵称首字加固定色，原型的简介和城市没有数据，不显示；关注用 `POST /social/follows`，乐观更新，未登录先 `requestSignIn('account')`（登录成功后意图是关注，所以直接设为已关注）；`useContentResource` 同样有 `touch()` / `refresh()`，登录引起的重新载入不会盖掉刚做的关注，落定后再读一次；游记只显示第一页的 20 篇。25 的筛选只有季节：默认「同一季节」，可切到「全部」（原型的时段芯片按决定 11 去掉，照片的「秋 · 日落」标签保留；基准照片没有公开日期时，没有季节可比，不显示季节选项），「没有任何匹配」与「筛选后为空」是两种空状态，后者给出重置。
- *纯函数*（`@hereandthen/core` 的 `public-photo.ts`）：`publicTimePrecision`、`publicSeason`、`publicSlot`、`sameSpotUnavailableReason`、`sameSpotInfo`、`matchesSameSpotFilter`、`sameSpotView`、`DEFAULT_SAME_SPOT_FILTER`、`shortPublicDate`、`avatarInitial`、`avatarToneIndex`。

**他人的游记、收藏关注评论与地图标签（#30）。**

- *Worker 的公开游记*（`public/blogs.ts`，构建在 `public/blog-public.ts`）：一篇游记「公开」要同时满足 `storage_state = cloudPublic`、没有删除、有发布页的选项（`public_location` 和 `public_time` 非空）、作者存在；不满足的一律答同一个 `404 { error: 'not_found' }`，评论接口和社交接口也一样。`pub_visible` 和 `pub_*` 只用来在 SQL 里找候选（列表按 `pub_published_at` 加 id 的游标分页，新在前），每个候选在提供时都重新构建：`validateDoc` 不过的文档当作不存在（不返回 500）；文档引用的照片只取作者**自己的**行（别人的照片 id 不算），用 `publicFieldsOf` 对着库里的源列和作者此刻的隐私区域重新算是否公开；再用 `toPublicDoc` 得到公开文档。响应里关于游记的一切（路线 `stops`、摘录、照片数、封面、起点终点名）都读自公开文档，不读存下的文档：`originName` / `destinationName` 是公开路线的第一站和最后一站的名字，**不用** `trip_summary` 里的名字（旅程的第一个事件常是家）；封面不公开时退到文档里第一张公开照片；`startDate` / `endDate` 来自 `trip_summary` 的起止时间加时区偏移。按视野列表时，SQL 用 `pub_*` 的框（经度跨 180° 的视野分成两段）找候选，返回前再按公开路线真实的站点框复核，所以过期的 `pub_*` 不会让游记出现在不该出现的地方（`total` 扣掉被复核去掉的）。一页的作者隐私区域、引用的照片、收藏数、评论数各查一次（D1 一条语句最多 100 个绑定参数，`IN` 按 90 个分块，照片的各块在一次 `db.batch` 里读出）；每篇游记最多查 `PUBLIC_BLOG_PHOTOS_MAX`（300）张不同的照片，列表一页最多 `BLOGS_PAGE_MAX_LIMIT`（20）篇。匿名的响应带 `Cache-Control: public, max-age=30`，带登录的（有 `viewer`）是 `private, no-store`，都带 `Vary: Authorization`。评论接口只对公开的游记有效，新在前，游标是 `encodePageCursor(创建时间, id)`，软删除的不出现，`canDelete` 对评论作者和游记主人为真。
- *社交接口*（`social/`）：收藏 `POST /social/favorites` 发的是目标状态，重复发送不变；游记只有在公开时才能收藏（否则 404），取消收藏随时可以（游记撤回后仍可取消，且不泄露它的收藏数）；地点只收 `osm`（`custom` 答 400 `no_place_page`）。每人最多 `FAVORITES_PER_USER_MAX`（1000）个收藏（地点收藏不要求地点已缓存，没有上限就能用垃圾 id 填表）：检查和插入是一条 `INSERT … SELECT … WHERE count < 1000`，满了答 409 `too_many_favorites`，重复发送已有的收藏仍是 200，取消随时可以。`GET /social/favorites` 返回每种最多 100 个，新收藏在前（两个 `IN` 查询都按 90 个分块，D1 一条语句最多 100 个绑定参数；`provider` 也占一个）：地点用 `places` 缓存里的名字（`pickPlaceName`，按 `Accept-Language`）和位置，缓存里没有的地点留在表里、等缓存有了再出现（`FavoriteBody` 不带位置，目前没有更好的办法）；游记只列仍公开的。关注发的也是目标状态，不能关注自己（400 `cannot_follow_self`），关注不存在的用户 404（取消随时可以），`GET /social/follows` 不含邮箱。评论 `POST /social/comments`：纯文本，去掉首尾空白，1 到 500 个字符（按码点），不含控制字符；每人 60 秒内最多 5 条（第 6 条 429 `rate_limited`，已删除的评论也算，防止发了就删；检查和插入是一条 `INSERT … SELECT … WHERE count < 5`，并发的请求也超不过）；删除是软删除，评论作者和游记主人可以删（游记不再公开后主人仍可删），别人 403，不存在或已删 404。所有 `/social` 响应是 `private, no-store`。
- *屏幕 22*（`features/public-blog/`，`/public/blog/[id]`）：封面（返回、分享，分享按钮在 `webUrl(webBlogPath(id))` 为 null 时不显示）、标题、作者行（点开拍摄者主页 `routes.publicUser`）和关注 / 已关注、统计（天、公里、站、照片）、路线、「用这条路线开始我的旅程」、路线要点、沿途、底部栏（收藏数、评论数、复制路线）。**路线用静态绘制，没有底图**（`RouteDrawing`：`core` 的 `projectRoute` 把站点投影成正北向的折线和编号圆点，`react-native-svg` 画；公开路线本来就没有轨迹，只有站点，绘制不需要图块、不和页面滚动抢手势、读完游记后离线也在，Web 页用 `renderRouteSvg` 画同一件事）。**路线要点**由公开摘要得出：起点和终点（名字加行程的起止日期）、全程（公里和天数）、有实地站时的「实地 n / 共 m 站」；公开文档里没有「作者提示」「日落机位」这类块，所以原型里这两行没有做，也没有站点时间（`poiCard` 不带时间）。统计里最后一格是**照片**（公开文档用到的公开照片数），不是原型的「实地照片」：公开 DTO 看不出一张照片是否被修正过位置，算不出实地照片数。**沿途**是公开文档的原生渲染（`BlogDocView`，导出可用）：`daySection` 标题、段落和标题（加粗、斜体、`http(s)` 链接）、`photo` 和 `photoGrid`（点开 `routes.publicPhoto`，缩略图角上有朝向度数）、`poiCard`（编号与路线一致，由 blog-schema 的 `poiCardNumbers` 算；`osm` 站点开 `routes.place`，有「实地打卡」标记）、`routeMap`（按 `day` 过滤的同一种绘制）、`noteQuote`（引文，加类型、分钟精度时的当地时间和地点名）；文档里不在 `photos` 里的照片不画。收藏和关注都是乐观更新，失败回滚并提示；未登录时先 `requestSignIn('account')`，登录后用目标状态请求（所以幂等），并静默重读一次以得到 `viewer`；登录会触发一次重新载入，它可能晚于乐观更新才到，所以 `usePublicBlog.touch()` 在更新前登记，开始得比最后一次更新早的载入结果被丢弃，更新落定后再 `refresh()` 一次。评论是屏幕内的浮层（不是原生 `Modal`，否则登录页会开在它下面）：列表、翻页、写评论（未登录显示登录入口）、删除自己的或自己游记下的。状态：加载、404（这篇游记已不再公开）、离线 / 超时 / 服务器错误带重试、没有服务器。
- *复制路线*：`plannedPlacesFromStops`（`core` 的 `public-blog-view.ts`）把公开站点转成 `PlannedPlaceDraft`：`osm` 带 provider id，`custom` 只留名字和近似位置，`point`（没有 POI 的事件质心）跳过，同一地点只留第一次；没有可复制的地点时提示而不跳转。`NewTripScreen` 打开时用 `peekPlannedPlaces` 读 `plannedRequestId`（处理完 `dropPlannedPlaces`；严格模式的第二次运行跳过）：`osm` 草稿在手机已有这个地点时直接用它的 `poiId`，没有就以 `names: { und: 名字 }` 写入 `pois`，`custom` 草稿变成只有名字的计划，同名只留一个；表单上加一句「这些地点来自你复制的路线」（`publicBlog:plannedFromRoute`）。其余都不变。
- *地图的路线和游记标签*：`useExploreBlogs`（`features/explore/`）和照片一样只在三种时机请求（打开标签、点「在此区域搜索」、重试），结果缓存 20 个查询、5 分钟，`core` 的 `blogsReducer` 管状态（`moved` 用和照片相同的 `viewportMoved`，结果被截断是 `nextCursor` 非空）。路线标签列出至少有两个站的游记（`routesOf`），卡片是缩小的路线绘制加标题和「作者 · 公里 · 站数」；游记标签是封面卡片。点卡片选中它（地图缩放到它的路线，回到地图时仍高亮）并打开屏幕 22。路线标签时地图用 `PhotoMap` 的 `route` 画每条路线的折线（选中的加粗，其余变淡），选中那条的站点是编号圆点，其余路线只在起点画一个可点的灰点（点它选中那条路线，卡片滚到可见）；游记标签只画选中那篇的路线。「在此区域搜索」在任一标签的视野移出范围时出现，点它会同时更新照片和当前标签的游记。照片卡片点一下选中并打开 `routes.publicPhoto`（#32），卡片角上的放大按钮和 `PublicPhotoViewer` 因此去掉。
- *新增的共享代码*：`apps/mobile` 增加对 `@hereandthen/blog-schema` 的 workspace 依赖（渲染要用它的类型、`validateDoc` 和 `poiCardNumbers`）；`packages/core/src/public-blog-view.ts`（`boxesIntersect`、`stopsBox`、`publicBlogsQueryFor` / `Key`、`blogFacts`、`plannedPlacesFromStops`、`projectRoute`、`parsePublicBlogsResponse` / `parsePublicBlogDto` 等响应检查、`blogsReducer`、`routesOf`）；`packages/blog-schema/src/stop-numbers.ts`（`poiCardNumbers`）。App 没有测试运行器，所以这些纯函数都在包里并有测试。
- *没有验证的*：真机上的版面和手势（屏幕 22、评论浮层、地图上的路线与编号点、`NewTripScreen` 的预填）只通过类型检查和 lint；Worker 的规则由 `apps/api/test/public-blogs*.test.ts` 和 `social.test.ts` 覆盖。


**游记生成与编辑（#28）。** 页面 20 `/blog/[id]`、26 `/blog/[id]/publish`、S3 工具 `/me/s3`，加上游记的同步。
- *草稿生成*（`packages/blog-schema/src/generate.ts`，纯函数，有测试）：`buildBlogDraft({ trip, events, photos, notes, language, labels, options, zones })` 返回 `{ doc, title, coverPhotoId, tripSummary, stats }`。每一天一个 `daySection`（天数取旅程的天数和事件的最大天号，至少一天），里面依次是：生成的一段话（`labels.daySummary`，没有地点、照片和笔记时省略）、当天的 `routeMap`（至少两站）、再按事件顺序：`poiCard`（有 POI 用它的 `osm` / `custom`，没有 POI 的事件用质心做 `point` 站；名称依次取 POI 按界面语言的名称、照片上用户给的地点名、`labels.unnamedPlace`；`onSite` 是该事件里有做过 `onSite` 的打卡）、有文字的随手记的 `noteQuote`（语音用转写，没有文字的不放）、照片（每组最多 3 张，一张用 `photo`，更多用 `photoGrid`，组的大小尽量均匀）。每个事件放几张：不多于 3 张全放，再多则 `3 + floor((n−3)/8)`，最多 6 张；一天最多 12 张（超出时从照片最多的事件起往下减，每个事件至少留一张）；挑哪几张（`selectPhotos`）：先取排名最高的一档（排名 = 照片关联了该 POI 或原图 GPS 在 150 m 内得 2，朝向已知得 1），一档放不下就按时间均匀抽稀。没有事件的照片不放；没有事件的笔记按时间放进当天末尾。每个块都有 `genKey`（`genKeys`，同一天里第二次出现用 `withOccurrence`；`point` 站的键用三位小数的坐标），封面取排名最高、最早的一张，`title` 是旅程名，`tripSummary` 的起终点是第一站和最后一站。`zones`（作者的隐私区域）里的地点保留 `poiCard`（`toPublicDoc` 提供时去掉），但名字不进生成的文字：天标题、概述、随手记的地点标签（笔记自己的位置在区域内也去掉）和 `tripSummary` 的起终点都只用区域外的站。生成结果一定过 `validateDoc`：天数最多 `maxDays`（更晚的事件落在最后一天），每天块数、整篇块数、不同照片数（`maxCitedPhotos`，超出时每天的份额变小，每个事件至少留一张）、标题和名称长度（天标题 120，旅程名和起终点 200，随手记 5000）都收敛到上限，最后 `fitDocToLimits` 在整篇字节或文字数仍超出时从末尾的天起去块（一次一成），所以长旅程得到较短的草稿，而不是打不开的游记。`docStats(doc)` 给出横幅上的天数、地点数和照片数（按当前文档算）。数据来自 `packages/db/src/blog-source.ts` 的 `loadBlogSource(db, tripId)`（旅程、按路线序的事件和它们的 POI、照片的有效位置和朝向、笔记；有测试），应用一侧的 `features/blog/draft.ts` 的 `generateDraft(tripId)` 把它和路线长度（`buildTripRoute`，轨迹或事件连线）交给生成器，句子由 `blog` 命名空间的 `draft.*` 文案拼成。`features/blog/blog-data.ts` 的 `ensureBlogForTrip(tripId)` 返回 `{ ok: true, id }`：旅程已有的游记（最近改过的），没有就生成草稿、`validateDoc` 之后写入 `blogs`（`generated_at` 为现在）；旅程不存在或草稿没通过检查（生成器已收敛到上限，这只是兜底）时返回 `{ ok: false, reason }`，什么都不写，页面说明原因。草稿用 `listPrivacyZonesQuery` 的当前隐私区域生成。
- *重新生成与「改过」的记录*：编辑器不记录用户改了什么，保存时由 `reconcileEdits(已存文档, 新文档)`（`generate-edits.ts`）补上 `mergeRegenerated` 需要的 `edited`：生成块的内容与已存版本不同，或在生成块之间的相对顺序变了（最长递增子序列之外的就是被移动的），就设为 `edited`；天的标题改了，天设为 `edited`（折叠不算）；粘贴出来的重复 `genKey` 只留第一个，后面的变成用户自己的块（`genKey` 为 null）。「重新生成」（`regenerateBlog`）：先让编辑器把手上的文档交出来（`flush`），再 `mergeRegenerated(当前, 新草稿)`；标题和封面用户设过就不动，`tripSummary` 换成新的，`generatedAt` 更新；合并结果先过 `validateDoc`（用户留下的加新草稿可能超出上限），没过就什么都不写，旧文档保持原样，横幅说明撞到的上限；成功时返回 `{ ok: true, doc, banner, meta, title, cover }`，编辑器把新标题和封面也换上；运行期间编辑器不可编辑（标题、封面、插入栏、正文都停用），期间敲的字不会被替换掉，而且如果编辑器手上还有存不下的内容（见下面的自动保存），不会开始重新生成；横幅写「已重新生成：保留了你改过的标题和第 N 天文字」（`preservedParts` 给出有用户内容的天；什么都没留下时只写「已重新生成」）。用户删掉的生成块下次重新生成会回来（`mergeRegenerated` 的已知限制）。
- *编辑器*（`features/blog/editor/`，`'use dom'`）：整个页面（横幅、封面、标题、日期行、文档、底部插入栏）都在 WebView 里，所以浏览器自己把光标滚进视野，插入栏跟着 WebView 一起被键盘顶起；原生一侧只有顶栏（返回、标题「游记」、发布）、选择器和数据库。`BlogEditorDom.tsx` 的 props 是可序列化的值（初始文档 JSON 文本、标题、日期行、封面 id、横幅、文案表、地点类型词表、底部安全边距）和原生一侧的异步函数：`onDoc(json)`、`onTitle`、`loadImages(ids)`、`pickPhotos`、`pickCover`、`pickPlace`、`pickNote`、`regenerate`、`onFlushed`；Expo 在每次原生一侧渲染时把非函数 props 整个重发一遍，所以原生一侧用 `useMemo` 把这个元素建一次，文档只通过一次性的 `initialDoc` 和 `regenerate` 的返回值进入，函数的身份每条消息都变，DOM 一侧一律经 `useRef` 读最新的。`useDOMImperativeHandle` 暴露 `flush()`：返回、安卓返回键、发布前都先 `flush()` 再等 `onFlushed`（最多 600 ms）。扩展是 `blogExtensions()` 加每个自定义节点的 React 节点视图（`node-views.tsx`：天、照片、照片组、地点卡、路线图、随手记引用）和 `EditingBehavior`（`@tiptap/pm` 的 history 与 gapcursor：撤销，以及两个非文字块之间的光标位置）。天的折叠是文档里的 `collapsed`（折叠后只显示标题和「N 个地点 · N 张照片 · N 条随手记」）；点中一个自定义块出现 ↑ ↓ ×（`commands.ts` 的 `moveBlock`，只在同一天内换位，删除用节点视图的 `deleteNode`）。底部插入栏：文字（光标后插一个空段，已在空段里就只聚焦）、照片（原生选择器列出旅程的照片，最多 9 张，一张插 `photo`，多张插 `photoGrid`）、地点（`/poi/pick`，`purpose: 'note'`，从最后一站附近开始；回来时在 `useFocusEffect` 里读 `picker-result`，没选就当取消）、路线（光标所在天的路线，该天已有就插全程）、随手记（旅程里有文字的笔记，语音用转写）。新块一律是用户自己的块（`genKey` 为 null），插在光标所在块的后面，光标在折叠的天里就先展开；`commands.ts` 是纯 ProseMirror 函数（状态进，事务出），测试在 `packages/blog-schema/test/editor-commands.test.ts`（11 项，用真实 Schema）。自动保存：DOM 一侧在最后一次修改 800 ms 后把整篇文档 JSON 交给 `onDoc`（页面隐藏、失去焦点、`pagehide` 也会交），原生一侧 `saveEditorDoc` 先 `validateDoc`，再 `reconcileEdits`，与已存相同就不写，否则 `upsertBlogQuery`（`updated_at` 更新，同步引擎 3 秒后推送）；标题 600 ms 防抖。`onDoc` 把结果交回 DOM 一侧（`DocSaveResult`）：存不下（文档超出某个上限，`docLimitOf` 说是哪个）时 DOM 一侧把文档继续记为未保存（`dirty`），顶部出红色横幅「没有保存：…撞到的上限…」，下一次修改或 `flush` 再试，所以文字不会丢在编辑器里；`flush` 返回是否存下（`onFlushed(saved)`），返回、安卓返回键、发布前如果存不下，会弹窗让用户选「继续编辑」或「放弃并离开 / 继续」，默认不丢。返回时防重入（第二次返回在冲洗期间被忽略，不会连退两页），卸载时也冲洗一次（iOS 滑动返回，尽力而为）。输入法组合期间的受控输入框：节点视图里的输入框（图说、天标题、随手记）用 TipTap 的 `flushSync` 渲染，输入与属性同步更新。
- *WebView 里的图片*：选择了 `data:` 地址，而不是缓存缩略图的 `file://`。依据：读了 `@expo/dom-webview` 的安卓实现（`DomWebView.kt`），WebView 开了 `allowFileAccess` 和 `allowFileAccessFromFileURLs`，所以打包后从 `file://` 加载的页面可以读缓存目录里的文件；但开发时页面由 Metro 以 http 提供，`file://` 图片会被拒绝，两种环境要一致，又不想为此打开 `useExpoModulesBridge`（它让页面在宿主 JS 里执行任意代码）。`data:` 在两种环境下都能用，代价是体积：编辑器里的节点视图用 `useImage(photoId)`（`images.ts`）按 id 登记需要的图，25 ms 内的请求合成一批，每批最多 6 张，通过 `loadImages` 向原生一侧要；原生一侧 `image-data.ts` 的 `loadImageData` 用 `mediaIndex.getThumbnailUri(照片, 448)` 取与图库同一套缓存的缩略图，用 `File.base64()` 读出，返回 `data:image/jpeg;base64,…`（约 15 到 60 KB 一张），照片不在了或读不出来返回 null，页面画「照片不可用」。图只要一次，页面不重发。路线图是 `blog-schema` 的 `renderRouteSvg`（640×260，无底图）内联的 SVG，只在站点列表变化时重算（停止输入 300 ms 后比较站点列表的文本，相同则不重画），敲字不重建 SVG。
- *键盘*：编辑器和 S3 页都放在 `KeyboardAvoidingView` 里（iOS 用 `padding`），安卓上再加 `use-keyboard-padding.ts` 的 `useKeyboardPadding()`：键盘出现 150 ms 后看容器有没有因为系统调整窗口而变矮（至少键盘高度的 60%），没有（边到边窗口不调整）就把键盘高度作为编辑器的下边距，所以两种系统行为都不会让键盘盖住编辑器；这个判断没有在真机上验证，S3 工具同时显示键盘高度和页面可视高度。光标可见：`useBlogEditor` 在选区变化、获得焦点、页面或 `visualViewport` 改变大小时用 `coordsAtPos` 取光标位置，超出文档区底边（扣掉 24 px）就 `scrollBy`；`editorProps.scrollMargin` 也设了。插入栏的按钮 `mousedown` 里 `preventDefault`，点它们不会让键盘收起。
- *发布（26）*：`BlogPublishScreen`。数字来自 `previewBlogPublish`（`generate-publish.ts`，有测试）：天数、公开路线的站数（`toPublicDoc` 去掉隐私区域内的卡片后的 `extractStops`）、游记用到的照片数（文档里的照片加封面，`blogPhotoIds`，只数还存在的）、照片部分用照片确认页的同一个 `previewPublish`，但只对有位置的照片算（「N 张会一起公开，其中 M 张仅在本地将先上传」「K 张位于隐私区域，不会公开，也不会出现在路线上」「已经公开」「属于另一个账号」）：服务器只提供有位置的照片，没有位置的照片单独一行「N 张没有位置，不会出现在公开的游记里」，不算在「会公开」里；已经公开的照片按这篇游记的选项收紧时写「N 张已公开的照片会改用这些更严格的设置（不会放宽）」（`stricter`）；用户自己写的文字里还提到隐私区域内的地点名时，页面列出在哪里（`findZoneMentions`：标题、第 N 天的标题 / 正文 / 小标题 / 图说 / 引用），提醒发布前自己改掉；选项是 `PublicOptions` 的同一组控件（`features/publish/controls`），初值是这篇游记上次发布的选择，没有发布过就用 `initialPublicOptions`（照片权限里的默认）。「发布游记」：`requestSignIn('publish')` 之后在一个事务里先对游记的全部照片 `changeOwnStorage`（目标 `cloudPublic`，所选选项，隐私区域内的照片被跳过，别的账号的照片保持原状并提示数量），再对其中已经公开的照片 `narrowOwnPublicPhotos`（规划器把它们当作 `unchanged`，所以选项原本到不了它们：按字段取更私密的一个，约 500 m 优于精确、仅日期优于到分钟、隐藏优于显示；展示尺寸不是隐私选项，保持照片原来的选择；永远不放宽；改过的照片 `updated_at` 更新所以会同步；完成提示里说有多少张改用了更严格的设置；没有公开选项的照片不动，否则它会变得可见），再 `setBlogStorageQuery`（`cloudPublic`、同一组选项，`published_at` 只在由非公开变为公开时设置）；「仅保存到 Cloud（私人）」：`requestSignIn('cloudStorage')` 后只把游记设为 `cloudPrivate`，照片不动；游记属于这台手机上的另一个账号时两个按钮都不能用（已登录且 `ownerId` 不是自己时在页面上停用并说明；没登录时发布前的登录之后再查）。撤回：编辑器顶栏在已公开时显示「已发布」，点开有「公开选项」和「撤回公开」（游记变回 `cloudPrivate`，照片保持各自的状态；没登录先 `requestSignIn('cloudStorage')`；`unpublishBlog` 同样检查游记属于当前账号）。已公开的游记在编辑器里加了还没公开的照片时，编辑器顶部出提示「N 张新照片还没有公开」和「去公开」（打开 26）：编辑器在修改后 1.5 s、回到前台时问原生一侧 `countUnpublished(照片 id)`（有位置、不在隐私区域内、还不是公开的照片数）；回到前台（页面可见、获得焦点，或原生屏幕重新获得焦点时的 `refresh()`）时还会对加载失败的图片重试（`retryFailedImages`）。
- *同步（应用一侧）*：`features/cloud/sync-pass.ts`：领取无主游记（`claimUnownedBlogs`），推送顺序是隐私区域、游记、照片（游记每次最多 `SYNC_PUSH_MAX_BLOGS` 篇，同一条 `syncPushedAt` 水位线，游记也算进 `createPushProgress`，所以水位线不会越过服务器没有确认的游记；服务器接受的游记 `markBlogsPushed`，较新的服务器版本 `applyRemoteBlogs`）；`blankLeavingBlog`：仅本地或已删除的游记推送时不带内容（标题、封面、行程信息、文档都清空），编辑一篇已经离开 Cloud 的游记不会再发它的文字；拉取：`keepLocalBlogContent` 先把服务器发回的「仅本地」标记（内容已清空）补上本机的内容，再 `applyRemoteBlogs`（只套用本机已有的、属于当前账号的游记）。`blogs` 表的本地写入与照片和隐私区域一样触发 3 秒防抖的同步。拉取到的游记套用到一篇正在编辑的游记（`applyRemoteBlogs` 照常按 `lwwWinner` 决定）时，编辑器**重新载入**那一版（不是推迟套用）：编辑器记着自己最后一次存下的文档、标题和封面，行的内容与之不同就说明是别处来的，提示「这篇游记在另一台设备上更新了」并用新内容重建编辑器；还没交出的最后不到一秒的输入随之丢掉（交出去就会用更旧的内容盖掉对方较新的版本）。
- *同步（服务器一侧）*：`apps/api/src/cloud/sync.ts` 的 `pushRows` 在隐私区域和照片之后处理 `blogs`（可选字段，M3 的客户端不发也收不到；最多 `SYNC_PUSH_MAX_BLOGS` 篇，超出 `413`，不是数组 `400`），逻辑在 `apps/api/src/blogs/`：`push.ts` 每行 `parseSyncBlogRow`、`updatedAt` 不超前于服务器时钟、`validateDoc`（不合格 `invalid`；仅本地和已删除的行不检查文档），已存在的行 `owner_id` 必须是本人（别人的 id 以 `invalid` 拒绝，写入带 `ON CONFLICT … WHERE owner_id`），与已存相同就接受不写，`lwwWinner` 输了则 `stale` 并带回服务器的行，但收窄公开范围（公开变为不公开、删除、变为仅本地）的行在时钟偏差内照样接受并以 `max(推送值, 库中值 + 1)` 存储（和照片同一规则）。仅本地或已删除的游记：服务器从没见过的不建行；见过的留一行「墓碑」（`id`、状态和时间，标题、封面、行程信息、文档、路线站全清空，`pub_visible` 为假），这样作者的别的设备能通过拉取知道，内容不留在服务器上（决定 13 里的「删除副本」就是这个意思）。`derive.ts`：游记公开 = `cloudPublic`、未删除、公开选项齐全（`isPublicBlog`），此时 `deriveBlog` 对文档做 `toPublicDoc`（不带照片，位置和时间取游记自己的选项，隐私区域取作者当前的）再 `extractStops`，得到公开路线（最多 300 站）和它的外接框，写进 `pub_*` 和 `blog_stops`；`store.ts`：一篇游记的写入是一个 `db.batch`（`server_seq` 加一、游记行、重写 `blog_stops`、`places`），`osm` 站在 `places` 里没有行、且 id 通过 `parsePlaceRef`、位置有效时才加一行提示（名称放在 `und` 语言下，位置和类型取自卡片；`INSERT … ON CONFLICT DO NOTHING`，不查已有行），已有的行永远不被游记改写（缓存是所有人共用的，作者不能改别人看到的地点名和位置），隐私区域内的站和私人游记不写 `places`；`push.ts` 把 `publishedAt` 截到 `min(publishedAt, 服务器时间 + SYNC_MAX_CLOCK_SKEW_MS)`（发布时间决定公开列表的顺序，未来的时间会把游记钉在最上面；拉回的是截过的值）；作者的隐私区域变化后 `recomputeBlogColumns` 重算该作者所有公开游记的 `pub_*` 和 `blog_stops`，每一篇的写入都带 `server_seq` 乐观保护（路线站用 `INSERT … SELECT … WHERE server_seq = 读到的值`，输掉的重读重算，最多 3 轮），不占 `server_seq`，所以不会让作者的设备重新拉取。照片可见性变化不影响路线和外接框，所以不需要重算：公开接口在提供时仍用 `toPublicDoc` 加此刻公开的照片重新构建。`pullRows` 现在合并三张表：每页最多 5 篇游记（文档大），某张表在这一页有放不下的行时页面停在那一行之前（`cutoff`），游标不会越过没发出去的行；`blogs` 字段总是返回。测试在 `apps/api/test/cloud-blog.test.ts`（30 项：往返与游标、归属、最后写入为准、时钟、墓碑、公开路线与外接框、位置取整、隐私区域内的站、随隐私区域重算、`places` 提示规则、发布时间截断、分页不丢行）。
- *未在设备上验证*：WebView 里的输入法（中文、日文、英文）、软键盘与插入栏和光标的关系、安卓边到边下的窗口调整、`data:` 图片在真机 WebView 里的体积与耗时、`File.base64()` 读缓存缩略图、`@expo/dom-webview` 的 `flush` 经 `injectJavaScript` 的实际往返时间（S3 工具就是测这个）、`BackHandler` 与 `useFocusEffect` 的交互、iOS 滑动返回时卸载冲洗能否送达、拉取重载编辑器时的体验。

### 7.5 应用层约定（M5）

M5（P2P 共享，#33，加 S6 工具 #7）分地基阶段和功能阶段。地基阶段（本节）定下契约：协议、`packages/core` 的纯规则、本地迁移 `0006`、`p2p-transfer` 模块的 TypeScript 契约与一个能编译的 Kotlin 骨架、`platform/p2p` 的接口与假传输、路由与占位页。之后原生实现和 App 界面两条线并行，只改各自的文件（见本节最后的「各功能改哪些文件」）；要改共享契约先改本文。

**M5 待定问题的决定。**

| # | 问题 | 决定 |
|---|---|---|
| 1 | 收到的副本 | 保存在 App 内的「收到的共享」，直到接收方删除，标注发送方名字和接收日期。接收方可以**明确地**把一张存到系统相册。它们不进照片索引（`photo_records`），所以不能放进 Cloud、不能公开、不能再通过 P2P 转发。存到系统相册之后，相册里是一张普通照片，下次扫描会像别的照片一样被索引：这是接收方自己的决定，保存前的确认框要说明 |
| 2 | 位置与朝向 | 「附带位置与朝向」关闭：传出的文件没有 GPS 和朝向（发送方改写 EXIF），清单里也没有。打开：位置和朝向取**有效值**（用户修正优先，写进传出文件的 EXIF）；落在发送方隐私区域内的照片仍然发送，但**去掉位置和朝向**（文件和清单都不带），创建页显示有几张 |
| 3 | 要不要账号 | 不要。发送方显示名：已登录账号的名字，否则「我的」里的昵称（设置 `p2pNickname`，默认设备型号 `Build.MODEL`），再否则「Phone」（`resolveSenderName`） |
| 4 | 两种加入方式 | 都端到端加密，每个会话一把新的会话密钥。**二维码（主要）**：二维码里有协议版本、会话 ID、热点名称和密码（热点路径）、主机和端口、会话密钥；任何地方都能用（热点），在同一 Wi-Fi 上也能用。**会话码（8 位数字，只限同一 Wi-Fi）**：接收方输入码，用 NSD 发现发送方，双方做一次临时 ECDH（P-256，API 30 自带，不需要额外库），发送方**必须批准**加入的设备（发送方的屏幕显示对方名字和 6 位验证码；接收方的屏幕在批准前只显示同一个验证码，发送方的名字要等批准后才从密封的加入应答里拿到），然后才把会话密钥用 ECDH 派生的密钥加密发过去；接收方在**开始下载之前**还要在自己的屏幕上确认「校验码一致」（`awaitingConfirm`），不一致就离开会话，所以居中的设备至少会在一端露馅。8 位码本身从不派生任何密钥 |
| 5 | 传输 | 发送方运行一个小的 HTTP 服务，接收方拉清单，再按 ID 逐个拉文件，可续传、有哈希校验；内容用 AES-256-GCM 按 64 KiB 分块加密。发送方按需读取原图（不预先复制整个相册），要求长边 2048px 时在原生侧缩放。M5 一个会话同时只有一个接收方，以后再支持多个 |
| 6 | 会话生命周期 | 发送方点「结束会话」、离开发送页，或 30 分钟没有动静，会话结束：热点关闭、密钥忘记、准备好的临时文件删除。中断的传输在会话存活期间可以续传。M5 不做前台服务：App 退到后台不会主动结束会话，但系统可能停掉服务，传输会中断，回到前台后接收方可续传（待定问题见第 12 节） |
| 7 | 权限 | 只有**热点路径**要权限：`NEARBY_WIFI_DEVICES`（Android 13+，声明 `neverForLocation`）/ Android 12 及以下用 `ACCESS_FINE_LOCATION`，并且按 Android 12 的要求把 `ACCESS_COARSE_LOCATION` 一起请求（两者都在清单里，`maxSdkVersion=32`；用户只给「大致位置」时精确位置仍缺，按被拒绝处理），用于 `startLocalOnlyHotspot` 和加入热点。**局域网路径**（会话码，或模式为 `l` 的二维码）不要任何位置或附近设备权限。所以 JS 按角色和路径请求：发送方走热点路径（`auto` 先试热点），接收方只在二维码带热点时请求（`p2pJoinPath`）。扫码用 `CAMERA`（expo-camera，已有）；接收方用 `WifiNetworkSpecifier` 加 `ConnectivityManager.requestNetwork` 加入热点，并把自己的连接绑在这个网络上，所以 App 的其他流量不受影响 |

**协议（版本 1）。** 纯规则和测试向量在 `packages/core/src/p2p-protocol.ts`（模块的单元测试必须和它给出同样的结果）；常量名在括号里。

- *两条路径。* `hotspot`：发送方 `startLocalOnlyHotspot`，在热点网关地址上监听；接收方扫码后加入热点再连接。`lan`：双方在同一 Wi-Fi，发送方在 Wi-Fi 地址上监听并用 NSD 广播；接收方扫码直接连，或输入会话码发现。会话码只在 `lan` 模式可用（`P2pSessionInfo.codeUsable`）。`startSession({ mode: 'auto' })` 先试热点，失败退到 `lan` 并在 `fallbackReason` 里说明原因。
- *二维码。* 文本是应用自己协议的链接：`hereandthen://share/join?v=1&s=<会话 ID>&k=<会话密钥>&m=h|l&h=<IPv4>&p=<端口>`，热点再加 `&i=<SSID>&w=<密码>`（SSID 和密码用 `encodeURIComponent`）。会话 ID 是 16 个随机字节的 base64url（22 个字符），密钥是 32 个随机字节（43 个字符），都不带填充。选择链接而不是 base64url 的 JSON：(1) 手机的相机应用扫到它会打开本 App，落在 `/share/join`，参数就是上面的 `v s k m h p i w`，所以应用内扫描和系统相机走同一条路；(2) 可读、可调试；(3) 版本放在 `v=`，将来 `v=2` 可以让旧版本明确答「版本不支持」而不是解析失败。典型热点载荷约 160 字节，QR 版本 9（53×53 模块，纠错级别 M）。解码（`decodeQrPayload`）拒绝：不是这个前缀（`not_p2p`）、`v` 不是 1（`unsupported_version`）、重复参数、会话 ID 或密钥长度不对、主机不是私有 IPv4（10/8、172.16/12、192.168/16、169.254/16，防止二维码把 App 指向公网；每一段是不带前导零的十进制，因为 `010.0.0.1` 在 `inet_aton` 里是八进制的 8.0.0.1）、端口越界、热点缺 SSID 或密码、`lan` 模式带了热点参数。
- *会话码。* 8 位均匀随机数字（`generateSessionCode`，无取模偏差），显示为 `4827 1935`（`formatSessionCode`），输入时空格、短横线、全角数字都可以（`normalizeSessionCode`）。它只是「集合点」：`lan` 会话在 NSD 里登记服务类型 `_hereandthen._tcp`、实例名 `hat-` 加码的 SHA-256 前 4 字节十六进制（`sessionCodeServiceName`，TXT：`v=1`、`sid=<会话 ID>`），接收方按这个名字找。约 26 位的码能被局域网里的人暴力找出，所以安全不靠它：靠发送方的批准和验证码。
- *配对（会话码路径，明文 JSON，无需认证）。* ① `POST /pair` `{ v, sid, name, clientId, commit }`，`commit` 是接收方临时公钥（P-256，65 字节未压缩点，base64url 87 字符）的 SHA-256（`publicKeyCommitment`）→ `{ requestId, senderPublicKey }`（发送方的名字不在这里：这个接口无需认证，名字只在密封的 `/join` 应答里给持有会话密钥的人）。② `POST /pair/:requestId/key` `{ receiverPublicKey }`：发送方核对 `commit`，通过后两边算出验证码并**此时才**在发送方弹出请求（`joinRequest` 事件：设备名加验证码）→ `{ state: 'pending' }`。③ `GET /pair/:requestId?wait=1` 长轮询（最多 `P2P_LONG_POLL_MS`）→ `{ state: 'pending' | 'denied' | 'expired' }` 或 `{ state: 'approved', sealed }`。先承诺、后公开，是为了让居中的设备无法反复生成密钥去凑出两边相同的验证码。验证码（`verificationCode`）= SHA-256(`hereandthen/p2p/v1/sas` ‖ 0x00 ‖ 会话 ID ‖ 0x00 ‖ 发送方公钥字节 ‖ 接收方公钥字节) 的前 4 字节按大端取模 10⁶，补零到 6 位，显示为 `483 291`（`formatVerificationCode`）。`sealed` 是 base64url(随机 12 字节 nonce ‖ AES-256-GCM(密钥 = HKDF-SHA256(ECDH 共享 x 坐标, salt = 会话 ID 文本, info = `hereandthen/p2p/v1/pair`, 32 字节), 明文 = 32 字节会话密钥, 附加数据 = `pair|<会话 ID>|<requestId>`))。批准超时 `P2P_JOIN_APPROVAL_TIMEOUT_MS`（120 秒，从公开密钥那一步起算）后答 `expired`。配对接口无需认证，所以限制都按来源地址算，谁也不能把别人挤出去：**每个地址每分钟**最多 `P2P_PAIR_RATE_PER_MINUTE`（5）个配对请求，超出答 `busy`；一个地址同时只有一个有效请求，新的请求取代它自己的旧请求；只有**公开了与承诺相符的公钥**的请求才计入每个会话最多 `P2P_PAIR_MAX_PER_SESSION`（20）个的上限（只发起不公开的、公钥对不上承诺的都不计）；还没公开公钥的请求（最多 16 个，超出时丢最旧的）从不阻挡任何别的请求。发送方的屏幕一次只批一个：已经公开公钥的请求排在后面（最多 3 个等待，更新的挤掉最老的等待者，各自从自己公开公钥起有 120 秒），轮到时才弹出，**不会因为别的地址的请求答 `busy`**。**已有接收方连着时**（`POST /join` 之后到它安静满 `P2P_PEER_STALE_MS`），新的配对请求和公钥都答 `busy`，也不触发任何事件；接收方用二维码连上时，还在等的请求作废。请求只属于发起它的地址（别的地址用同一个 requestId 读到 `not_found`）。拿到会话密钥后，接收方像扫码一样 `POST /join`。
- *接口（认证 = `Authorization: Bearer <令牌>`，下表「密」= 请求或响应体是密封 JSON）。*

  | 接口 | 认证 | 说明 |
  |---|---|---|
  | `POST /pair`、`POST /pair/:id/key`、`GET /pair/:id` | 无 | 配对，见上，明文 JSON |
  | `POST /join` | 是，密 | 请求 `{ v, clientId, name }`，响应 `{ senderName, quality, metadata, total, ready }`。已有另一个 `clientId` 的接收方在 `P2P_PEER_STALE_MS`（60 秒）内活动过：`409 busy`；同一个 `clientId` 可以重复加入（重连）。发送方此时发 `peer` 事件。清单还没设置：`425 not_ready`，接收方重试 |
  | `GET /status` | 是，密 | `{ state: 'waiting' \| 'active' \| 'done', total, ready, settled }`，也是心跳 |
  | `GET /manifest?from=N&wait=1` | 是，密 | 清单页，见下；`wait=1` 在 `ready` 没有超过 `N` 且没有准备完时长轮询 |
  | `GET /files/:id` | 是 | 文件的密文，`Range: bytes=a-` 或 `a-b` 续传；`200` 或 `206`，`Content-Length`，`Accept-Ranges: bytes` |
  | `POST /ack` | 是，密 | `{ ids, failed }`：已存好并校验过的、和放弃的。`ids` 里的发送方删临时文件并记为 `settled`（之后 `404`）；`failed` 里的**不 settle**：文件留着，仍可再取（接收方重新加入后重试，见「续传与校验」），只算「已处理」，所以全部 `settled` 或 `failed` 后状态变 `done`，之后再有人取它又回到 `transferring`，取成功再 `done` |

  HTTP/1.1，明文（局域网内的热点本身有 WPA2，局域网路径上内容靠 AES-GCM 保密），每个响应带 `Content-Length`，不用分块编码，请求头不超过 16 KiB、请求体不超过一个线上分块（65552 字节）。错误是不密封的 `{ "error": "<错误码>" }`，状态码见 `p2pHttpStatus`。只有带令牌的请求算「活动」（刷新 30 分钟的空闲计时）；没通过认证的请求（含 `/pair`）不刷新它，也不会让发送方的状态变化。`Authorization` 令牌 = HKDF-SHA256(会话密钥, salt = 会话 ID 文本, info = `hereandthen/p2p/v1/auth`, 16 字节) 的 base64url（`deriveAuthToken`）；令牌在明文 HTTP 里出现，被嗅探到的人只能下载他解不开的密文（也能让「一次一个接收方」的占位失效，M5 接受这个风险）。
- *加密与分块。* 所有密钥都由会话密钥经 HKDF-SHA256 派生，salt 一律是会话 ID 的 UTF-8 文本、IKM 是解码后的 32 字节密钥：**元数据密钥**（info = `hereandthen/p2p/v1/meta`）加密密封 JSON，**文件密钥**（info = `hereandthen/p2p/v1/file` ‖ 0x00 ‖ 条目 ID）每个文件一把。明文按 `P2P_CHUNK_BYTES`（65536）分块，每块独立 AES-256-GCM，线上是密文 ‖ 16 字节标签，所以除最后一块外每块 65552 字节（`P2P_WIRE_CHUNK_BYTES`），文件的线上长度 = 字节数 + 16 × 块数，空文件也有一块（`p2pWireBytes`）。nonce 是 12 字节：「nonce 基」的最后 8 个字节与块序号（大端）异或（`p2pChunkNonce`）。文件的 nonce 基是清单里该条目的 `nonce`（准备文件时随机生成，同一条目不变，所以续传的密文逐字节相同）；密封 JSON 的 nonce 基是发送方的响应头 / 接收方的请求头 `X-HAT-Nonce`（每个消息随机的 12 字节，base64url 16 字符），密封 JSON 恰好一块（不超过 64 KiB，清单页为此限制为 `P2P_MANIFEST_PAGE_ITEMS`=50 条、名字不超过 `P2P_ITEM_NAME_MAX`=128 个字符）。附加数据：文件块 `file|<条目 ID>|<最后一块为 1，否则 0>`（防截断和重排），密封 JSON `meta|<s2r 或 r2s>|<GET 或 POST> <路径，不含查询>`（防止把一个响应当成另一个）。条目 ID 在会话内从不复用（同一把文件密钥加同一个 nonce 基绝不加密两种内容）。
- *续传与校验。* `Range` 的起点必须是 65552 的整数倍且小于线上长度，否则 `416 range_invalid`。接收方把明文写进 `<id>.<ext>.part`，已完整解密的块数 × 65536 就是续传点（半块丢弃）；续传前重新读已有的部分算 SHA-256。每块标签失败 = `decrypt_failed`（删 `.part` 从头来）；写完后字节数和 SHA-256 必须与清单一致，否则 `hash_mismatch`（删 `.part` 从头来）；每个文件最多 `P2P_FILE_ATTEMPTS`（3）次，间隔 `P2P_RETRY_BACKOFF_MS`（1、2、4 秒）；成功后改名为 `<id>.<ext>`（`receivedFileName`，不使用对方给的文件名，条目 ID 限定为 `[A-Za-z0-9_-]{1,64}`，所以不会有路径穿越）。接收方一次只拉一个文件。**放弃的文件可以重取**：用完 3 次仍失败的文件，接收方在 `ack` 的 `failed` 里报给发送方，发送方不 settle 它、不删它的临时文件（算「已处理」，因此不让会话卡在 `done` 之外，也不占 32 个提前准备的名额；这些临时文件留到会话结束），接收方重新加入（`download` 结束后接收方的本地会话就没了，要重新 `joinWith*`，同一个 `clientId` 不会被 `busy` 挡住）再 `download(skipItemIds)` 时可以再取一遍。
- *清单。* `GET /manifest?from=N` 的响应（密封）是 `P2pManifestPage`：`{ v: 1, sid, sender, quality, metadata, total, from, ready, items }`。条目只追加：发送方按顺序在后台准备（缩放、改 EXIF、算 SHA-256），`ready` 之前的条目是定稿的（`bytes` 和 `sha256` 是**实际要传的文件**的，缩放或去 EXIF 之后）；接收方一页页读到 `ready == total`。发送方最多提前准备 `P2P_PREPARE_AHEAD`（32）个尚未被 `ack` 的条目，临时文件放在缓存目录，`ack` 后删除、会话结束全删，所以磁盘占用有上限；不需要改写的原图（要求原图、附带位置、不在隐私区域、EXIF 已是有效值、没有 XMP 和 IPTC）不复制，直接读原图算哈希、传输时再读一遍。条目：`{ id, name, bytes, mime, width, height, takenAt, offsetMin, lat?, lng?, heading?, sha256, nonce }`；`lat` 和 `lng` 同时出现；「附带位置与朝向」关闭时三者都没有（`metadata: false` 的页面里出现就是无效）；`width` 和 `height` 是传出文件应用 EXIF 方向之后的像素。校验函数是 `parseManifestPage` / `parseManifestItem`，接收方原生侧和 JS 在写库前各校验一次。
- *图片处理（发送方原生侧）。* `quality = long2048`：长边大于 2048 的缩到 2048（`P2P_LONG_EDGE_PX`，不放大），应用 EXIF 方向，重新编码为 JPEG（质量 `P2P_RESIZE_JPEG_QUALITY`=90），MIME 和扩展名随之改成 `image/jpeg`；重新编码的文件只写回拍摄时间、`OffsetTimeOriginal`、厂商和型号，再按下一条处理位置。`metadata = 'strip'`：去掉所有 GPS 标签和 GPSImgDirection，并且**整块去掉 XMP**（不论里面有没有「GPS」：XMP 里可能有城市名、全景照的朝向 `GPano:Pose...`）和 IPTC（JPEG 的 APP13/Photoshop 段，City、State、Country、Sublocation 在那里）；`'write'`：把 GPS 和 GPSImgDirection（`GPSImgDirectionRef = T`）写成 `lat`/`lng`/`heading`，值为 null 的标签删除，XMP 和 IPTC 同样去掉（它们可能和有效值矛盾），文件里已经是同样的值、又没有 XMP/IPTC 的可以不重写。ExifInterface 既读不出也删不掉 IPTC 和 PNG 的文本块，所以这两样由模块自己的 `MetadataStripper` 无损地过滤（只删块，像素不动）。ExifInterface 不能写的格式（HEIC、AVIF）在需要改 EXIF 时重新编码为 JPEG（质量 95）并更新 MIME。不再预先复制整个相册。
- *限制与超时（`p2p-protocol.ts` 里的常量）。* 每个会话最多 `P2P_MAX_ITEMS`（2000）张，超出 `too_many_items`（创建页的 `exceedsLimit`）；单个文件最多 `P2P_MAX_ITEM_BYTES`（200 MiB）；接收方一个会话最多收 `MAX_SESSION_BYTES`（8 GiB）和「空闲空间减 `DISK_MARGIN_BYTES`（256 MiB）」中较小的那个：清单一页一页读，每读一页就把这一页里没被跳过的条目大小加到累计，超过就在取这一页的任何文件之前以 `disk_full` 拒绝（已存好的留着），取每个文件前还会再看一次剩余空间；空闲 `P2P_IDLE_TIMEOUT_MS`（30 分钟）；请求 `P2P_REQUEST_TIMEOUT_MS`（30 秒）；热点启动 `P2P_HOTSPOT_START_TIMEOUT_MS`（20 秒）；加入热点 `P2P_WIFI_JOIN_TIMEOUT_MS`（45 秒）；NSD 发现 `P2P_DISCOVERY_TIMEOUT_MS`（15 秒）。会话期间原生侧保持屏幕常亮（窗口标志）、持有 Wi-Fi 锁，传输时持有 CPU 唤醒锁，会话结束全部释放。
- *错误码（`P2P_ERROR_CODES`）。* 模块的拒绝是 `ERR_P2P_<大写蛇形>`，HTTP 错误是 `{ error }`，同一套：`unsupported`、`not_implemented`、`permission_denied`、`hotspot_unavailable`、`hotspot_failed`、`wifi_join_failed`、`wifi_join_denied`、`lan_unavailable`、`peer_not_found`、`invalid_payload`、`version_unsupported`、`unauthorized`、`join_denied`、`join_timeout`、`busy`、`session_ended`、`session_expired`、`too_many_items`、`not_found`、`not_ready`、`range_invalid`、`decrypt_failed`、`hash_mismatch`、`source_unavailable`、`disk_full`、`network_lost`、`timeout`、`cancelled`、`internal`。App 一侧统一成 `P2pError`（`code` 是上面的值）。
- *测试向量（会话 ID `AAECAwQFBgcICQoLDA0ODw` = 字节 0 到 15，密钥 `__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA` = 字节 255 递减到 224，由 `node:crypto` 算出，`packages/core/test/p2p-protocol.test.ts` 固定了前几项）。* 令牌 `LZOyqkPPUOwaLOaQDeq38w`；元数据密钥 `d349cffc5cc45adbdf6c01105eb09a92d10982fd06c54c4e5575fef19707854b`；条目 `p1` 的文件密钥 `7fd1b4e6bf3091a1cc9f81658185bc2bbf978fb950202f836979dc0863338ef4`；nonce 基 `AAMGCQwPEhUYGx4h`（字节 0、3、6……33）的块 0 nonce `000306090c0f1215181b1e21`、块 5 `000306090c0f1215181b1e24`；用上面的文件密钥、块 0 的 nonce、附加数据 `file|p1|1` 加密明文 `hello photo`，输出（密文 ‖ 标签）`ec081acbf111529845012c5c06132f9498123210880a92606a1260`。配对：发送方私钥 32 个 0x07、接收方私钥 32 个 0x09（P-256）→ 公钥 `BB4YUy_UdUwC8wQdnHXOszuD_9gax85P6ILMscmLxYlupGwxHE4v9A3ZajZT5uRURdMt_khuztdcepDGoYiBwKM` 和 `BHE1-k_ZOgnc6Yu_aBtL_PUOfA1jVOYq-wv_KjQpYXhl7UwfAt25Aj7lalV-UV1qncZsEfIglg3llDNN9Yh3ZyQ`，ECDH 共享 x 坐标 `69d220c6ab7e6194927a8ca5da112e573c08dfccb743d3f7f76900484511feb5`，配对密钥 `eaea433a94db76492e5f51cfe7743149f9cbab7f20e9f45f602072787b85ebbe`，验证码 `692754`，接收方公钥的承诺 `2MawxwRPq7v-bDBSn96iYvNaZrtFTNMjU1Px3TtaSTE`；会话码 `48271935` 的服务名 `hat-fb33595c`。

**原生实现的要求（给 `p2p-transfer` 的 Kotlin）。**

- HTTP 服务端和客户端直接用 `java.net.ServerSocket` / `Socket` 写（协议只有上面几个接口，约 300 行），不引入 NanoHTTPD、OkHttp 等依赖。原因：Android 默认禁止明文 HTTP（`HttpURLConnection` 和 OkHttp 都遵守网络安全策略，发布版会拒绝 `http://192.168.43.1`），而不想为此在整个 App 打开 `usesCleartextTraffic`；自己写还能完全控制流式、`Range` 和背压。接收方的 socket 用 `network.socketFactory` 创建，绑在热点网络上。
- 热点：`WifiManager.startLocalOnlyHotspot`，API 30 起从 `LocalOnlyHotspotReservation.softApConfiguration` 取 SSID 和密码；主机地址取热点接口的 IPv4（取不到时用 `192.168.43.1`）；监听 `ServerSocket(0)`（系统分配端口）。失败原因映射到 `hotspot_unavailable`（Wi-Fi 关、定位服务关（Android 12 及以下）、设备不支持）或 `hotspot_failed`（`ERROR_NO_CHANNEL`、`ERROR_TETHERING_DISALLOWED`、`ERROR_INCOMPATIBLE_MODE`、`ERROR_GENERIC`）。有些手机启动热点会断开已连的 Wi-Fi：S6 要记录这一点。
- 加入热点：`WifiNetworkSpecifier`（`setSsid`、`setWpa2Passphrase`）加 `NetworkRequest`，`ConnectivityManager.requestNetwork(request, callback, P2P_WIFI_JOIN_TIMEOUT_MS)`；系统会弹出「连接到……」对话框，用户拒绝是 `wifi_join_denied`，超时或失败是 `wifi_join_failed`；不调用 `bindProcessToNetwork`。会话结束或取消时 `unregisterNetworkCallback`。
- NSD：`NsdManager.registerService` / `discoverServices` / 解析；持有 `WifiManager.MulticastLock`。
- 保存到系统相册（`saveToLibrary`）：`MediaStore.Images` 插入到 `Pictures/HereAndThen`（Android 10+ 的分区存储不需要权限）。只接受应用 `files/p2p/` 下的文件（规范化路径检查，`download` 的目标目录同样），并检查文件头的魔数与声称的图片类型一致（JPEG、PNG、GIF、BMP、WebP、HEIC/HEIF、AVIF），所以 JS 不能让它把数据库或别的私有文件拷进用户的相册。
- `isImplemented()` 现在返回 true（原生线完成后的状态）；它返回 false 时 App 把模块当作不存在（`P2PTransport.isSupported()` 为假）。
- *原生线的实现细节（Kotlin，`apps/mobile/modules/p2p-transfer/android`）。* 协议规则、加密、分块、HTTP、配对状态机、清单和准备流水线都是不依赖 Android 的纯 Kotlin，JVM 单元测试（`:p2p-transfer:testDebugUnitTest`）覆盖测试向量，并用回环套接字把发送方和接收方真实地跑一遍（续传、哈希错误、重试、取消、配对、空闲超时、一次一个接收方、提前准备 32 个）。HTTP 服务端每个连接一个请求（`Connection: close`）。陌生人可以只开连接不说话、或一个字节一个字节地喂请求头，所以容量按「证明过什么」分开：新连接读请求头，**总共最多 5 秒**（`HEAD_DEADLINE_MS`，无论怎么慢地来，请求体再给 10 秒），同时最多 6 个这样的连接、每个来源地址最多 2 个，满了就关掉**最老的**那个读头的连接（所以真正的接收方，一连上就发完请求头，不会被只占着连接的人饿死）；请求头里带了会话令牌的连接转到 8 个「已认证」槽位，陌生人占不到；其余的（配对调用或乱七八糟的）转到 4 个配对槽位，仍计入来源地址。服务端的每个线程（`p2p-http`、`p2p-tick`、`p2p-prepare`）都有自己的未捕获异常处理器：记日志、结束会话，绝不让异常把 App 带走；`Http.Server` 对处理器里抛出的任何 `Exception` 在发出响应头之前答 `source_unavailable`，之后只关闭连接；`prepareLoop` 把任何 `Exception`（含 `IOException`）当作这一张照片读不了。发送方的准备细节：`long2048` 只缩长边大于 2048 的照片（不放大，不为凑数重新编码），其余按 `metadata` 处理；JPEG 和 PNG 先由 `MetadataStripper` 在临时副本里去掉元数据块（JPEG：所有 XMP 段和 APP13；PNG：`eXIf`、`tEXt`、`zTXt`、`iTXt` 块，ImageMagick 的 `Raw profile type exif` 和 XMP 都在这些块里），再用 ExifInterface 清除 GPS 标签（`write` 再写入有效值）；块结构读不通的 JPEG/PNG 重新编码。PNG 里的位置信息只会在 `eXIf` 或文本块里，所以处理之后 PNG 是干净的；PNG 不会因此变成 JPEG。HEIC、AVIF、WebP（ExifInterface 读不到 WebP 的 XMP）需要或可能需要改 EXIF 时重新编码为 JPEG 质量 95；HEIC/AVIF 里有任何 XMP 也算「需要」。清单里的文件名、MIME 和大小以 `ContentResolver` 为准（`OpenableColumns.DISPLAY_NAME`、解码得到的类型、实际读到的字节数），JS 给的 `name`、`mime` 只是提示。读不了的原图（`source_unavailable`）从清单里去掉：`total` 变小，发送方发 `fileFailed` 事件，接收方每页读到最新的 `total`。接收方在同一个会话里复用同一个 `clientId`（模块存活期间），中断后重连不会被 `busy` 挡住；`download` 成功、失败或取消后接收方的本地会话就结束了（`ended`），续传要重新 `joinWith*` 再 `download(skipItemIds)`（假传输也一样：下载结束后会话就没了）。网络类错误（`network_lost`、`timeout`）在一个文件用完 3 次重试之后让整个 `download` 失败，其余错误只让这个文件失败。发送方的热点消失（接收方加入的热点掉线）报 `network_lost`（一个 `fatal` 的 `error` 事件加被中断的那次调用以 `network_lost` 拒绝），不再显示成「已取消」；JS 一侧即使收到的是后来的 `cancelled`，也以最近那个 `fatal` 错误的码为准。加入请求被拒绝、过期或作废后，发送方发一个 `state` 事件，报告**真实**的状态（`waiting`、`connected`，或会话早已是 `transferring` / `done`），界面据此收起批准对话框（契约没有单独的「取消请求」事件）。`pairing` 状态只在从 `waiting` 进入时才发，所以一个请求不会把正在传输的发送方屏幕拨回「等待加入」；`joinRequest` 事件本身不改阶段。
- 清单里的数字（SHA-256、AES-GCM、HKDF、ECDH）都用 `java.security` / `javax.crypto`（API 30 都有）；用上面的测试向量写单元测试，放在 `android/src/test/java/expo/modules/p2ptransfer/`，并把 `:p2p-transfer:testDebugUnitTest` 加进 `.github/workflows/android.yml` 的 Gradle 命令。

**模块契约。** `apps/mobile/modules/p2p-transfer/src/P2pTransfer.types.ts` 的 `P2pTransferNativeModule`（Kotlin 模块名 `P2pTransfer`，类 `expo.modules.p2ptransfer.P2pTransferModule`）：`isImplemented()`；`getCapabilities()`（`hotspot`、`lan`、`wifiEnabled`、`wifiConnected`、`locationEnabled`、`apiLevel`、`deviceName`）、`getPermissionStatus(role, path)`、`requestPermissions(role, path)`（`path` 是 `hotspot` 或 `lan`，`lan` 路径什么权限都不要；缺的权限名是 `nearbyWifiDevices` / `fineLocation` / `coarseLocation`）、`setScreenSecure(secure)`（当前窗口的 `FLAG_SECURE`：二维码在屏幕上时不能截屏、录屏，最近任务里也看不到缩略图）；发送方 `startSession({ senderName, mode, idleTimeoutMs? }) → { sessionId, mode, qrPayload, code, codeUsable, host, port, ssid?, passphrase?, fallbackReason?, idleDeadline }`、`setManifest({ quality, items })`（条目是 `P2pSourceItem`：`id`、`content://` `uri`、`name`、`mime`、尺寸和时间提示、`metadata: 'strip' \| 'write'`、`lat`/`lng`/`heading`；第一个文件被取走之前可以重复调用，之后 `busy`）、`approveJoin(requestId, allow)`、`endSession()`；接收方 `joinWithQr(payload)`、`joinWithCode(code)`（都返回 `P2pJoinResult`）、`download(destDir, { skipItemIds })`（返回 `{ received, failed, bytes }`）、`cancel()`、`saveToLibrary(uri, displayName, mime)`。所有事件走一个事件名 `onEvent`，载荷是 `P2pEvent`：`state`、`joinRequest`（发送方：`requestId`、`deviceName`、`verificationCode`）、`joinPhase`（接收方：`connectingWifi`、`discovering`、`pairing`、`awaitingApproval`、`joining`，配对开始后带 `verificationCode`）、`peer`、`progress`（整个会话的进度加当前文件，每秒最多 4 次）、`fileReceived`（`item`、`file://` `uri` 和 `name`：文件在目标目录里的名字，App 用它拼出存储路径，因为 `uri` 里 App 目录的写法 `/data/data/<包名>` 和文档目录的 `/data/user/0/<包名>` 可以不同）、`fileFailed`、`error`（`fatal` 的后面跟 `ended`）、`ended`（原因 `ended`/`idle`/`cancelled`/`completed`/`sender_ended`/`error`）。进度里的 `itemsDone` 包括之前续传时已存好的。

**平台接口与假传输。** `src/platform/p2p/`：`types.ts` 的 `P2PTransport`（`isSupported`、`capabilities`、`hotspotSupported`、`permissionStatus`、`requestPermissions`、`startSession`、`setManifest`、`approveJoin`、`endSession`、`joinWithQr`、`joinWithCode`、`download`、`cancel`、`saveToLibrary`、`onEvent(listener) → 取消订阅`），数据类型从模块重新导出；`adapter.ts` 的 `p2pAdapter` 包装模块（`requireOptionalNativeModule`，模块不在或 `isImplemented()` 为假时 `isSupported()` 为假，其余调用拒绝 `unsupported`），进入原生前先校验（二维码、会话码、条目数和 ID），所有拒绝统一成 `errors.ts` 的 `P2pError`；`fake.ts` 的 `createFakeP2PTransport(options)` 是内存里的假传输，两个角色都能演：发送方开会话后 `joinDelayMs`（默认 3 秒）有个「Demo Receiver」加入（热点模式走二维码，`lan` 模式走会话码并给出 `joinRequest`，等 `approveJoin`），拿到清单后模拟传输；接收方 `joinWithQr` / `joinWithCode` 接受任何合法输入、找到「Demo Sender」，`download` 把生成的小图片（BMP）写进 `destDir`，结束后（成功、失败、取消都一样）接收方的会话就没了，和原生一样要重新加入才能再下载；选项 `failFirstAttempt` 让指定的照片（`demo3` 这样的 ID）第一次下载失败、重新加入后到达，用来试「部分失败」和重试；会话码 `00000000` / `11111111` / `22222222` 分别触发 `peer_not_found` / `join_denied` / `join_timeout`，二维码 SSID 含 `DENY` 触发 `wifi_join_denied`。`index.ts` 导出 `p2p`：`appConfig.features.p2pFake`（环境变量 `EXPO_PUBLIC_P2P_FAKE=1`，改后重启 Metro）为真时是假传输，否则是 `p2pAdapter`；某个界面不管开关都想要假传输（S6 的演示模式）就自己调 `createFakeP2PTransport()`。

**纯规则（`packages/core`）。** `p2p-protocol.ts`：常量、`P2pErrorCode`、会话 ID / 密钥 / 码的生成与校验、`encodeQrPayload` / `decodeQrPayload` / `decodeQrParams`、`verificationCode`、`publicKeyCommitment`、`sessionCodeServiceName`、密钥派生（`deriveAuthToken`、`deriveMetaKey`、`deriveFileKey`）、分块与 nonce 算术（`p2pWireBytes`、`p2pChunkNonce`、`p2pFileAad`、`p2pMetaAad`、`parseP2pRange`）、消息类型、清单类型与校验、`resolveSenderName`、`sanitizeP2pName`。`p2p-selection.ts`：`resolveP2pSelection(candidates, scope, options, zones)`，范围是 `area`（地图框，含跨 180° 经线的框）、`time`（起止都含）、`manual`（所选 ID，不论有没有位置），选项 `includeUnknownHeading`（对三种范围一视同仁：关闭就去掉没有朝向的照片，手选的也一样，创建页显示去掉几张）、`includeMetadata`；位置和朝向用有效值（候选里已经是修正优先的值），隐私区域内的照片去掉位置和朝向；原图不可读的照片不发送（`unavailable`）；按拍摄时间从旧到新排序，没有时间的在后；返回 `items`（`P2pSelectedItem`：`id`、`location`、`headingDeg`、`metadata`）、`counts`（`inScope`、`notFound`、`unavailable`、`unknownHeadingExcluded`、`selected`、`withLocation`、`withHeading`、`zoneStripped`、`unknownHeadingSelected`、`noLocation`）、`exceedsLimit`。`qr.ts`：`encodeQr(text, ecc)` / `qrSvgPath(qr)`，见下面的依赖说明。

**本地数据。** 迁移 `0006_m5_received_photos`：`received_photos`（`id`、`session_id`、`item_id`、`sender_name`、`received_at`、`file_path`（相对文档目录，如 `p2p/<会话 ID>/<条目 ID>.jpg`）、`original_name`、`width`、`height`、`bytes`、`mime`、`taken_at`、`taken_offset_min`、`lat`、`lng`、`heading_deg`（发送方没发就为空）、`saved_to_library_at`），`(session_id, item_id)` 唯一，所以续传或重复下载只存一次；只存本机，没有同步列，删除是硬删除（接收方删掉就是删掉）。查询在 `packages/db/src/received-photos.ts`：`insertReceivedPhotos`（每条语句 16 个绑定值，每批 `RECEIVED_PHOTO_CHUNK_SIZE`=50 行）、`receivedPhotosQuery`、`receivedPhotosOfSessionQuery`、`receivedPhotoQuery`、`receivedSessionsQuery`（收到的共享列表：每个会话一行，发送方名、最后接收时间、张数、字节数）、`receivedItemIdsQuery`（续传用）、`markSavedToLibraryQuery`、`deleteReceivedPhotos` / `deleteReceivedSession`（返回要从磁盘删的路径）。设置 `p2pNickname`（`AppSettings`，可空字符串）是 `app_settings` 里的一行。接收的目录是 `mediaFiles.uriOf('p2p/<会话 ID>')`。写库的是 JS（在 `fileReceived` 事件里校验清单条目后逐个写入），原生模块不碰数据库。

**路由。** 见 `src/navigation/routes.ts` 的表和「M5 params」：`/share/new`（原型 10 创建共享：`scope` 为 `area`/`time`/`manual`，`bbox`、`from`、`to`，手选的照片走 `putSelection` 的 `requestId`；`parseShareNewParams`）、`/share/session`（发送方的活动会话，状态在功能自己的 store 里）、`/share/join`（扫码或输入会话码；系统相机打开的二维码链接也落在这里，`parseShareJoinParams` 给出解码后的 `link`）、`/share/receive`（`sessionId?`）、`/share/received`（收到的共享）、`/share/received/[id]`（一个会话）、`/share/received/photo/[id]`（一张，`received_photos.id`）、`/me/s6`。页面文件现在是占位，由 `src/features/share` 替换。入口：地图底部面板的「共享这片区域」和右侧框选按钮（`area`）、照片详情的「加入共享」和图库多选（`manual`）、时间线（`time`）、「我的」里的「收到的共享」「加入共享」「昵称」和 S6 入口。

**二维码依赖。** 二维码显示不用 `react-native-qrcode-svg`：它不满足第 8 节。最近一次发布（2026-10-28）满足第 4 条，但这个包在 2026-09 到 10 月发了 25 个版本，最近的 20 个都是近两周内发的；它依赖已标记「no longer maintained」的 `text-encoding`（最后更新 2022-06）和 2025-11 之后没有更新的 `qrcode`（第 4 条要求 6 个月内有发布）；而需求（一段 200 字节以内的文本）用 `packages/core/src/qr.ts` 的约 300 行自写编码器就能满足（第 6 条：现有依赖和标准库能做到就不加依赖）。编码器是 Project Nayuki 公有领域参考实现的 TypeScript 写法：字节模式，版本 1 到 20，纠错 L/M/Q，自动选掩码；验证方式：343 个随机文本（覆盖三个纠错级别的 56 种版本组合）与 `qrcode` 在相同版本和掩码下逐模块比较全部相同，并用 jsQR 解码全部成功（这些比较在仓库外做，`qr.test.ts` 固定了几个矩阵的指纹）。渲染是 `src/ui/QrCode.tsx`（react-native-svg，已有依赖）：黑底白码，四个模块的白边，深色主题下也不变。扫码用 expo-camera 的 `CameraView`（`onBarcodeScanned`、`barcodeScannerSettings={{ barcodeTypes: ['qr'] }}`，Android 上是随包的 ML Kit，不依赖 Google Play 服务）；不要用 `launchScanner`（那个依赖 Play 服务）。

**未在设备上验证。** 整个原生传输（热点启动、`WifiNetworkSpecifier` 加入、NSD、ECDH 配对、AES-GCM 流、续传）、二维码在真机屏幕上被另一台手机扫到、`CameraView` 的 QR 识别、系统相机打开 `hereandthen://share/join` 链接、不同品牌手机上的热点行为（包括启动热点是否断开 Wi-Fi）。S6 的软件环境完成了契约、假传输和占位页；真机数据由 `/me/s6` 在两台手机上取得，结果记入第 9 节。

**各功能改哪些文件。** 共享文件（上面各项）已经建好；两条线只改自己的：
- *原生线*：`apps/mobile/modules/p2p-transfer/android/**`（Kotlin 实现、`src/test/java/expo/modules/p2ptransfer/` 下的单元测试、模块的 `AndroidManifest.xml` 和 `build.gradle`）、`.github/workflows/android.yml` 里加 `:p2p-transfer:testDebugUnitTest`。TypeScript 契约（`src/P2pTransfer.types.ts`）和协议（`packages/core/src/p2p-protocol.ts`）已定；要改先改本文和那两个文件，并通知界面线。
- *界面线*：`apps/mobile/src/features/share/**`（创建页、发送方会话页、加入页、接收页、收到的共享、S6 工具、会话 store、「我的」里的昵称和入口）、`apps/mobile/app/share/**`、`apps/mobile/app/(tabs)/me/s6.tsx`、地图（底部面板和框选按钮）和照片详情里的入口、「我的」页的入口、i18n 命名空间 `share`（三个文件，见第 7.1 节）。界面线用 `p2p`（`@/platform/p2p`）开发，设 `EXPO_PUBLIC_P2P_FAKE=1` 就不需要原生实现。

**共享界面（#33）。** 代码在 `src/features/share/`，页面文件 `app/share/**` 和 `app/(tabs)/me/s6.tsx` 只是薄壳。要点：

- *状态在 store，不在页面。* `sender-store.ts`（zustand）持有发送方的会话：`startSender(plan)` 依次 `startSession({ mode: 'auto' })`、`setManifest`，把传输的事件折叠成阶段 `starting → waiting → pairing → connected → transferring → done → ended`（或 `error`，带错误码），保存二维码信息、批准请求、进度、速率（`nextRate`）和 S6 要的完成记录。`receiver-store.ts` 持有接收方：`joinShare(target)`（二维码文本或 8 位码）、`downloadShare()`、`retryDownload()`、`cancelReceiver()`。页面只读 store。两个 store 通过 `transport.ts` 的 `transport()` 取传输：默认是 `p2p`（`EXPO_PUBLIC_P2P_FAKE=1` 时是假传输），S6 的演示模式临时换成 `createFakeP2PTransport({ receiveItems: 100 })`，离开 S6 页面就换回。
- *创建页（10）。* 范围、选项和计数全来自 `resolveP2pSelection`（候选照片是 `useScopedPhotos` 的有效位置和朝向，加上隐私区域）；「创建会话 · N 张」在 N 为 0、超过 `P2P_MAX_ITEMS`、或没有原生模块时禁用并写明原因，所有被去掉的照片（原图读不到、方向未知、已不在图库）和落在隐私区域内的照片（决定 2）各有一行说明。时间范围复用旅程的 `DatePickerModal`，柱状图是 `dayHistogram`；手动选择的「继续选择」是页内的全屏宫格选择（`PickPhotosModal`），不另开路由。清单条目 ID 是 `p1`、`p2`……（会话内唯一，不暴露图库 ID）；`name` 是 `IMG_0001.jpg`、`mime` 是 `image/jpeg`，这只是显示用的提示：索引里没有原文件名和 MIME，原生侧要以 ContentResolver 里的真实值为准并写进清单。原图的 `content://` URI 由 `p2pSourceUri` 从索引的 `sourceKind`/`sourceId`（文件夹来源再加上 `sources.grant_ref`）拼出，拼不出的照片视为读不到。
- *权限。* 创建和加入前按角色和路径先 `permissionStatus(role, path)`：发送方走 `hotspot`（`auto` 先试热点），接收方只在二维码带热点时走 `hotspot`，会话码和 `l` 模式的二维码走 `lan`，什么都不问；缺权限时先用对话框说明用途（Android 13+ 的「附近的设备」不用于定位，12 及以下的位置权限只用于热点，精确和大致位置一起请求），再请求；被永久拒绝时给「去设置」。相机权限由扫描页自己请求，永久拒绝时提示改用会话码。
- *发送方会话页。* 等待阶段显示二维码（`QrCode`，显示期间窗口设 `FLAG_SECURE`，因为二维码里有会话密钥和热点密码）、会话码（只在 `codeUsable` 时，即 `lan`）、热点或同一 Wi-Fi 的说明，热点失败退到 `lan` 时显示原因；会话码路径的加入请求是一张底部批准单（设备名加 6 位验证码，120 秒倒计时，允许或拒绝；点空白处等于拒绝）。连接后显示每个文件和总的进度、速率；传完后会话保持到用户结束。离开页面（返回键、手势、「结束会话」）结束会话（决定 6）：有人连接时先确认，否则直接结束；App 退到后台不结束。保持亮屏由原生侧的窗口标志负责（本节「限制与超时」），JS 没有为此加依赖。
- *加入页和接收页。* 扫码页只在相机权限通过后挂 `QrScannerView`，同一个码 3 秒内只处理一次；二维码链接从系统相机打开时不会自动加入，先显示确认卡片（热点链接显示 SSID），因为聊天里的链接不应该让手机自己去连热点。输入会话码页说明只限同一 Wi-Fi 且需要对方批准；配对期间显示 6 位验证码供核对。加入成功后 `router.replace` 到 `/share/receive`，它自动开始下载（会话码加入的先在这里确认「校验码一致」，确认前 `downloadShare` 什么都不下载；不一致就取消并回到输入页）；每个 `fileReceived` 事件校验清单条目后写一行 `received_photos`（路径由事件的 `name` 拼成 `p2p/<会话 ID>/<条目 ID>.<扩展名>`，`name` 必须正是这个条目的文件名，校验不过的条目会删掉文件），所以中断后已收到的都在，「重试」用 `storedItemIds` 跳过它们；一次 `download` 以失败或取消收场后，`cleanupReceivedSession` 删掉这个共享目录里没有行对应的文件（没下完的 `.part`、没记上的文件），打开「收到的共享」时 `deleteReceivedOrphans` 再清一遍 `p2p/` 下所有没有行的文件和没有行的共享目录（正在接收的会话除外）；模块已忘记会话时，二维码加入的会自动重新加入，会话码加入的回到输入页（需要对方再批准）。离开接收页时若正在传，先确认再取消。
- *收到的共享。* `/share/received` 是每个会话一行（`receivedSessionsQuery`），详情是 3 列宫格，照片页显示发送方、接收日期、拍摄时间、尺寸，位置和朝向只在对方发了才显示。「保存到相册」先确认（说明副本是普通相册照片、下次扫描会被索引、之后可以放进 Cloud 或公开），成功后写 `saved_to_library_at`；删除一张或一次共享先删行再删文件（会话的目录一并删）。收到的照片不在 `photo_records`，所以没有 `/photo/[id]`，也进不了图库、地图、Cloud。
- *入口。* 地图底部面板「共享这片区域」把当前视野作为 `bbox` 打开创建页；右侧的框选按钮进入框选模式：地图组件画不了矩形，所以在地图上盖一个固定的虚线框（`BoxFrame`），用户移动、缩放地图，确定时用 `boxFromViewFractions`（按视野的地理范围和框在屏幕上的位置，纬度按 Web Mercator 插值）算出框住的范围，下面的条上显示框内有几张。照片详情的「加入共享」（手动范围，经 `putSelection`）已启用。「我的」增加「共享」一组：收到的共享、加入共享、共享时显示的名字（设置 `p2pNickname`，默认设备型号，登录后以账号名称为准）；开发者链接增加 S6。图库的多选按钮进入的是批量设置页（照片权限），没有可挂共享的位置，所以图库多选暂时没有共享入口。
- *S6 工具（`/me/s6`）。* 发送方取索引里最新的 100 张原图可读的照片，长边 2048px、不带位置，开会话；接收方用同一个加入面板（`JoinPanel`）加入并自动下载。两边都报告成功数和成功率、总耗时、MB/s、最慢一张、每张耗时（连续到达的间隔）和失败的错误码（`summarizeBench`），可用系统分享导出文本（`formatBenchReport`）；发送方还记录开会话前后是否连着 Wi-Fi，用来回答「开热点是否断开了原来的 Wi-Fi」。演示模式在一台手机上用假传输跑通整个工具。收到的测试照片可以一键删除。
- *假传输的用法。* 设 `EXPO_PUBLIC_P2P_FAKE=1` 并重启 Metro：创建会话约 0.6 秒后显示二维码，3 秒后虚拟接收方加入并开始「传输」；加入页输入任意 8 位码都会成功，`00000000`、`11111111`、`22222222` 分别演示找不到会话、被拒绝、超时，二维码的 SSID 含 `DENY` 演示拒绝加入热点；接收时写入 12 张小图并出现在「收到的共享」。要演示会话码路径的批准单，在 `platform/p2p/index.ts` 里临时给假传输传 `{ capabilities: { hotspot: false } }`。
- *还需要两台真机验证的。* 相机识别屏幕上的二维码和系统相机打开链接、各权限弹窗的实际文案和顺序、热点模式下对方手机的系统连接确认、开热点对原 Wi-Fi 的影响、批准单在真实 NSD 路径上的时序，以及上面所有「未在设备上验证」的部分。

## 8. 依赖准入标准

新增依赖必须满足以下全部条件，并在本文第 3 节登记。不满足时，要写明理由和退出方案。

1. 同时支持 Android 和 iOS（只用在适配器中的平台专用库除外，需登记）。
2. 支持 New Architecture；如果有原生代码，必须能通过 autolinking 或 config plugin 接入 Expo CNG。
3. 许可证为 MIT、Apache-2.0、BSD 或同等宽松许可；商业许可需要先经过确认。
4. 最近 6 个月内有发布或维护记录，并且对已知的严重 issue 有响应。
5. 核心功能不能因为它而依赖 Google Play 服务。
6. 现有依赖和标准库都不能满足需求。

平台专用依赖登记：

| 依赖 | 平台 | 用途 | iOS 替代方案 |
|---|---|---|---|
| androidx.exifinterface | Android | 读取 EXIF | ImageIO |
| `LocationManager`（含 `FUSED_PROVIDER`） | Android | 行程轨迹 | Core Location |
| `WifiManager.startLocalOnlyHotspot` | Android | P2P 临时热点 | 用 `NEHotspotConfiguration` 加入热点，以及局域网传输 |
| Storage Access Framework（`DocumentsContract`、`takePersistableUriPermission`） | Android | 本地文件夹来源 | security-scoped bookmark 和 `UIDocumentPickerViewController` |
| `WifiNetworkSpecifier` 加 `ConnectivityManager.requestNetwork` | Android | P2P 接收方加入发送方的热点 | `NEHotspotConfiguration` |
| `NsdManager` | Android | P2P 局域网路径的服务发现 | Bonjour（`NWBrowser` / `NetService`） |
| `MediaStore.Images` 插入 | Android | 把收到的照片明确地存进系统相册 | PhotoKit（`PHPhotoLibrary.performChanges`） |

## 9. 开工前的技术验证

以下验证在 M0 阶段完成。表中阈值是初始目标，验证后按实测结果修订本文。测试设备为一台中端 Android 手机（例如 Pixel 7a 或 Galaxy A55）。朋友中如果有人用没有 Google 服务的国行手机，再加一台这样的手机。

| 编号 | 内容 | 通过标准 |
|---|---|---|
| S1 | `media-index` 对 2 万张照片做首次全量扫描，包括 GPS、朝向和缩略图 | 全量 ≤ 90 秒；没有变化时增量扫描 ≤ 2 秒；扫描过程中 UI 不卡顿 |
| S2 | MapLibre 加 OpenFreeMap 显示 2 万个点：原生聚合、视野内 200 个缩略图、朝向图标、路线 | 平移和缩放时帧率 ≥ 50 fps，无明显图标闪烁 |
| S3 | TipTap 运行在 Expo DOM components 中：中文、日文和英文输入法，软键盘遮挡，插入自定义节点，5000 字文档 | 输入无丢字，键盘不遮挡光标，App 与 WebView 之间的保存往返 ≤ 200 ms |
| S4 | whisper.rn 转写 60 秒的中文、日文和英文语音 | 转写 ≤ 30 秒，人工评估可读；记录模型大小和内存峰值 |
| S5 | `track-recorder` 在前台服务中连续记录 8 小时 | 不被系统杀掉；记录耗电率；确认不申请后台定位权限也能工作 |
| S6 | `p2p-transfer` 用临时热点在两台 Android 设备之间传输 100 张长边 2048px 的照片 | 成功率 100%，记录耗时 |
| S7 | Photon 通过 Worker 代理，在 5 个测试地点（洛杉矶、东京、巴黎、悉尼、中国的一个景区）做附近 POI 和名称搜索；如果有国行手机，在上面运行全部本地模式功能 | 每个地点的附近列表前 10 条中包含预期地点；中文、日文和英文名称搜索都能找到目标；国行手机上功能可用 |

M0 进度（2026-10-28）：S1 和 S2 的测试工具已实现，尚未在真机上取得数据，阈值不变。S1 工具在「我的 → S1」页，输出总数、有 GPS、有朝向、无 GPS 的数量，以及总耗时、原生扫描耗时、SQLite 写入耗时、JS 线程最长卡顿和缩略图探测。S2 工具是地图页的「合成 2 万点」开关。S2 目前不含「视野内 200 个缩略图」和路线；帧率需要在真机上用 `adb shell dumpsys gfxinfo io.github.ticoag.hereandthen` 观察，页面上的 fps 只是 JS 线程帧率。

M4 地基阶段（2026-10-29）：S3 的软件环境已验证，真机测量没有做。`apps/mobile` 装了 TipTap 3.32.0、react-dom 和 `@expo/dom-webview`，一个临时 `'use dom'` 组件通过了类型检查、`expo export --platform android` 和 `expo prebuild`（详情见第 3.6 节）。输入法、软键盘遮挡、5000 字文档和往返耗时的测试工具是 #28 的 `/me/s3` 页，结果由人在真机上跑完后记在这里。

M4 #28（2026-10-29）：S3 工具 `/me/s3`（「我的」里与 S4、S5、S7 并排）已实现，真机数据还没有，阈值不变，#4 保持打开。它在页面上放一个和游记编辑器同一套的 TipTap（同样的 Schema、节点视图、保存路径），上面是控制区，下面是编辑器：(1) 按中文、日文、English 各加 5000 字（`s3Paragraphs`，每段 240 字，正好 5000 字符），页面显示字数、JSON 长度和块数；(2) 逐个插入自定义块（文字、照片、照片组、地点、路线、随手记，照片用生成的色块代替），点中块后用 ↑ ↓ × 移动或删除；(3) 保存往返：「App→WebView→App」由 App 调 DOM 组件的 `requestSave(token)`，DOM 把整篇文档 JSON 交回，App 用 `performance.now()` 计时，连续 20 次，显示次数、中位数、p95 和最大值（`summarizeTimings`，p95 取最近秩）；「WebView→App→WebView」由 DOM 一侧计时（自动保存的每一次也计入），两者都显示；通过标准是中位数和 p95 都不超过 200 ms（`meetsRoundTripLimit`），页面给出「达标 / 超过」；(4) 键盘与光标：App 一侧的键盘高度（`Keyboard` 事件）、DOM 一侧的页面可视高度、文档区底边、光标底边和「光标在文档区内」；(5) 一份人工测试步骤（中文、日文、English 输入法，光标在中间和末尾，旋转与收起键盘，每种块，5000 字后滚动和输入），可以在页面上展开。输入法的「无丢字」只能由人看：工具不判断。没有真机的这一轮另做了一件事：把 `expo export --platform android` 导出的 DOM 包放进无头 Chromium，用一个模拟的 Expo 桥（`ReactNativeWebView`、`$$native_action` 与结果）跑游记编辑器，共 39 项检查（渲染、折叠、图片占位、块之间的间距、输入、通过 CDP 的输入法组合事件、插入、移动与删除、重新生成、`flush`），S3 页的 DOM 包另有 9 项（加 5000 字、每种块、`requestSave`、计时、光标状态），全部通过；这不代替真机，WebView 的输入法、软键盘与系统字体仍要在手机上看。

M5 地基阶段（2026-10-29）：S6 的契约和软件环境完成，真机测量没有做。协议、`p2p-transfer` 模块的 TypeScript 契约和 Kotlin 骨架、`platform/p2p`（含假传输）、本地表和路由占位页都已建好（第 7.5 节）；原生传输的实现和 `/me/s6` 工具页是后续两条线的工作。S6 的阈值不变：两台 Android 手机之间用临时热点传 100 张长边 2048px 的照片，成功率 100%，记录耗时；工具页应报告每张照片的耗时、总耗时、成功数、失败的错误码，并记录手机型号、Android 版本和启动热点是否断开了原来的 Wi-Fi。#7 保持打开。

## 10. 阶段划分

| 阶段 | 内容 | 平台 |
|---|---|---|
| M0 | 单仓库与工程骨架、CI、Cloudflare 账号与 Wrangler 环境、第 9 节的技术验证 | Android |
| M1 | 本地模式：数据源、索引、地图、按朝向查看、时间轴、图库、照片详情、补充位置与朝向（原型 01–09） | Android |
| M2 | 旅程：旅行模式、随手记、打卡、POI（含 Worker 代理）、事件视图与路线（原型 15–19） | Android + Workers |
| M3 | 账号与 Cloud：邀请码注册、同步、照片权限、批量设置、公开确认、隐私区域、公开地图（原型 11–14） | Android + Workers |
| M4 | 游记与公开内容：游记编辑、地点页、他人的游记、Web 页面（原型 20–22） | Android + Workers |
| M5 | P2P 共享（原型 10） | Android |
| M6 | iOS：补全第 5 节列出的原生实现 | iOS |

## 11. 以后正式进入各市场时的扩展

前期不做以下工作。第 5 节的抽象规则保证它们以后可以通过增加适配器和部署来完成，而不需要改功能代码。

- **中国大陆**：增加 `cn` 构建变体；`PhotoMap` 增加高德实现（GCJ-02 只在适配器中转换）；`PoiProvider` 改用高德；后端和数据迁到中国境内（Cloudflare 不能满足数据境内存储要求）；手机号实名、内容审核、APP 备案和 ICP 备案；上架国内应用商店。
- **欧洲、日本、澳洲、美洲**：隐私政策、数据导出与删除接口、举报和下架流程、在用户同意后才初始化 SDK；按法务意见决定是否需要数据驻留。
- **规模增大时**：底图改为 R2 上的 Protomaps PMTiles；POI 改为自建 Photon 或导入开放 POI 数据；如果 D1 的容量或查询能力不够，评估 Postgres/PostGIS（可通过 Hyperdrive 从 Workers 访问）。
- **应用商店**：上架 Google Play 时提交相册权限声明，并评估是否需要单独的国内商店版本。

## 12. 待定且影响技术的问题

1. ~~**Cloud 何时要求注册登录**，以及本地数据迁移到账号下的规则。~~ 已在 M3 地基阶段决定：第一次 Cloud 操作时登录，首次登录时 `owner_id` 为空的行归该账号，只上传不是 `localOnly` 的照片；见第 7.3 节。
2. **朋友中是否有人用没有 Google 服务的手机。** 这决定 S7 是否需要国行手机。是否提供 Google 登录：M3 不提供（登录用邮箱验证码），以后要加时需要安装 `expo-web-browser` 并按第 8 节登记。
3. **minSdk 30** 是否覆盖朋友们的手机。
4. M3 之后仍待定：公开照片的举报和审核（决定推迟）、Cloud 存储额度与计费（M3 不设额度，只记录 `replica_bytes`）、显示别的设备上的照片（需要没有本地原图的索引行）、轨迹点和自定义地点是否同步。
5. ~~**M4 的产品问题**（游记发布确认、公开内容排序、作者排除自己的照片、首版互动、轨迹能否公开）。~~ 已在 M4 地基阶段决定，见第 7.4 节。
6. M4 之后仍待定：评论和公开游记的举报与审核（前期只有朋友，推迟）、公开路线上自定义地点能否被他人看到（M4 以近似位置出现，没有地点页）、带斜杠的地点 id 在真机上经 expo-router 往返、S3 真机结果。
7. ~~**M5 的产品问题**（收到的副本能保留多久、能否转发、要不要账号、位置和朝向怎么处理、两种加入方式的安全性）。~~ 已在 M5 地基阶段决定，见第 7.5 节。
8. M5 之后仍待定：长传输要不要前台服务（M5 不做，退到后台系统可能停掉服务）、一个会话支持多个接收方、热点路径能否同时保持原来的 Wi-Fi（取决于手机，S6 记录）、会话码路径的 NSD 在客户端隔离的公共 Wi-Fi 上不可用时怎么提示、收到的照片是否要在 Cloud 同步。

## 参考来源（2026-10 核对）

- [Expo SDK 56 changelog](https://expo.dev/changelog/sdk-56)
- [MapLibre React Native v11 migration guide](https://maplibre.org/maplibre-react-native/docs/setup/migrations/v11)、[getting started](https://maplibre.org/maplibre-react-native/docs/setup/getting-started)
- [OpenFreeMap](https://openfreemap.org)
- [Photon（komoot）](https://github.com/komoot/photon/wiki)
- [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits)
- [Cloudflare Images: transform via Workers](https://developers.cloudflare.com/images/worker)、[pricing](https://developers.cloudflare.com/images/pricing/)
- [Google Play target API level requirements](https://developer.android.com/google/play/requirements/target-sdk)
- [Better Auth](https://better-auth.com/docs)
