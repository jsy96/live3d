# AI Live3D 桌宠

AI 驱动的 3D 桌面宠物：VRM 模型 + Electron 透明窗口 + Three.js 渲染，支持摸头 / 拖拽 / 戳 / 双击等手势互动，可点击穿透不挡桌面。架构上渲染层与 Electron 壳完全解耦，同一套代码桌面与手机浏览器共用——桌面端起局域网服务，手机扫码即让桌宠「跑进」手机屏幕（触摸手势全兼容），WebSocket 双向同步支持手机端换模型/换动作，还能一键把桌宠在电脑和手机之间「赶来赶去」。**云版彻底无电脑**：页面托管在腾讯云 CloudBase CDN，任何设备打开固定链接即是完整播放器，跨设备同步走 CloudBase 实时数据库（匿名登录 + watch 推送）——电脑从此可开可不开。

- Gitee 仓库：<https://gitee.com/jsy96/live3d>
- 云版入口：**`https://zc.leige.online/`**（Cloudflare Worker 前置 + 腾讯云 CloudBase 托管内容；备用直连 `https://ajmj-d2g1eishpbe7677fe-1301305388.tcloudbaseapp.com/pet/`——腾讯测试域名，浏览器首次访问会弹「风险提醒」确认页）
- 当前版本：**v1.0.261130-8**（版本号唯一来源：`main/version.js`，显示于托盘菜单/tooltip 与 `?debug=1` 角标）

## 更新记录

- **v1.0.261130-8**（2026-11-30，换衣服提速·老金反馈「加载太慢」）
  - 实测定位：同模型穿衣本就快（~190ms）；慢在**换模型首次转穿 2773ms**，其中大头是「生成贴图后编码 3 张 2048 WebP」**挤占主线程**（动画冻结、界面卡死 2-3 秒——体感的"加载慢"）
  - **编码后台线程化**：`canvasToBlob` 改走 `OffscreenCanvas.convertToBlob`（Chromium 后台线程编码，主线程只花 ~27ms 拷贝；无 OffscreenCanvas 的老设备回退原路径）
  - **穿上不等编码**：重放完成模特即穿衣返回，贴图编码+写缓存在后台补（`cacheRenderInBackground`，re-read 合并防覆盖）；实测**首次转穿 2773ms → 65ms（43 倍）**，后台 3 秒内缓存就位，下次秒穿
  - 保存异步化：缩略图+配方+元数据同步秒写（列表立即出现、立即可按配方转穿），大贴图后台补写；**无配方衣服保持同步编码**（无可重放路径必须落盘）；保存 2192ms → 1043ms
  - 缓存穿衣的贴图解码改并行（`Promise.all`，总耗时=最慢一张而非求和）；重放 raycast 只打衣服网格（跳过脸/发/身体三角形）
  - **修画板笔画跨模型的真 bug**：UV 反查的单材质 mesh 分支没校验材质——画板点反查命中**脸 mesh 的同 UV 坐标三角形**（每张贴图都用满 0-1 UV 空间），锚点飞到头后 raycast 全 miss；修复后画板笔画配方可正确重放（e2e 用「岛内安全坐标」`testBoardUV` 稳定复现）
  - e2e 扩到 **36 项**（新增 testBoardUV/testDiag 钩子），连续多轮全绿

- **v1.0.261130-7**（2026-11-30，画衣间内 2D 贴图画板·老金需求「在画衣间里编辑，模特身上实时展示」）
  - 面板新增**方形贴图画板**（棋盘格底，位于部位标签正下方、首屏核心位）：直接在展开的贴图上拖笔画画，**3D 模特实时同步穿**（画的即 CanvasTexture 本身）；画在贴图空白区（无 UV 面片处）不会显示到身上——所见即所穿
  - **部位标签改单选**（= 画板当前编辑的部位，模特直画也只画它，杜绝误画别的部位）；填充拆两档：**🪣 填本件 / 🎨 填全套**；原"贴图预览"小图由画板取代
  - **画板笔画同样跨模型**：贴图坐标 → 三角形重心反查 + 蒙皮权重还原到当前姿势 → 骨骼锚点（每 3 点采样），配方重放语义与模特直画完全一致；e2e 验证画板笔画配方可重放到 B 模型
  - 修面板 flex 布局塌陷：`.wd-body > *` 补 `flex-shrink:0`（overflow≠visible 的 flex 子项自动最小高度为 0，17 个部位 chips 被压成 0px 高不可见）
  - e2e 扩到 **36 项全绿**（新增：画板渲染、画板笔画绘制+配方锚点记录）；CDP 截图视觉验收：首屏「部位标签→画板→工具→色板」完整、画板黄笔迹画在衣片上时模特胸口同步出现

- **v1.0.261130-6**（2026-11-30，修手机上衣服名字输不进去·老金反馈）
  - 根因：`body { user-select:none }`（桌宠手势需要）被输入框继承——**iOS Safari / 荣耀等老 WebKit 内核对 user-select:none 的输入框直接拒绝输入**（桌面 Chromium 不受影响，CDP 原生键盘事件实测桌面打字正常，所以只在手机上炸）
  - 修复：全局 `input, textarea { user-select:text; -webkit-user-select:text }` 让输入框豁免；e2e 加 computedStyle 断言防回归，33 项全绿

- **v1.0.261130-5**（2026-11-30，跨模型同步衣品·老金需求）
  - **衣服带配方**：保存衣服时自动记录整套「配方」——填充记为**部位类型**（tops/bottoms/shoes/cloth，按材质名归类），画笔/橡皮每一笔记为**骨骼锚定坐标**（VRM normalized rig 标准骨骼空间下的偏移，与具体模型无关，rig 根的朝向/摆位全被抵消）
  - **跨模型转穿**：衣柜里其他模型的配方衣服出现「🎁 转穿」按钮——按本模型自己的 rig+UV 重放配方生成同款并穿上，成品缓存进该衣服（每个模型首穿生成一次，之后秒穿）；换模型时若正穿着配方衣服**自动跟着穿**到新模型
  - **重放引擎**：填充按部位类型映射目标材质（`source-atop` 保镂空）；笔画把锚点经目标骨骼位姿还原成 3D 点、沿骨骼→点方向 raycast 打到目标表面取 UV 再画（正面画正面、背面画背面）；身高近似换算笔刷物理尺寸；**绝不重放到皮肤/脸**（只落 cloth 类部位）；撤销/重做与配方日志同步回退，穿上后可继续编辑再存（配方延展）
  - 存储升级：`pieces` 改 `{id, recipe, renders: {model: items}}`（旧 `items` 字段读取时自动迁移）；`clothes` 元数据加 `hasRecipe`；旧版无配方成衣标注「仅原模型可穿」
  - 修 VRM 0.x rig 根缺失（`normalizedHumanBones.root` 不存在——用 hips 父节点兜底，之前导致笔画无锚点/重放空转）
  - e2e 扩到 **32 项全绿**（新增：配方记录、second-instance 切 B 后自动重放穿上、配方续编辑）；视觉验收：A 画的「绿白条纹+胸口红笔迹」转穿到 B——条纹按 B 自己的剪裁环绕贴合、红笔迹落在胸口、未画到皮肤

- **v1.0.261130-4**（2026-11-30，跨模型穿衣实测·老金问「一个模型的衣服能否给另一个模型穿」）
  - **结论：不能直接穿**。实测把 AvatarSample_A 的上衣贴图导入 B 的上衣材质：衣服版型还在（网格是 B 自己的），但图案挤压变形、外来肤色块混进衣服、肩颈接缝错乱——远看勉强、近看穿帮；不同来源模型（Twist UV 重叠仅 16%）更是完全乱套
  - 数据佐证：A/B/C 顶点数各不同（7919/8198/9208，衣服网格不同款）、UV 图集重叠 A↔B 约 80%（同系列模板大体对齐但岛屿细节错位）、材质名不同（F00_006_01_Tops vs F00_008_01_Tops，衣柜按「模型+材质名」绑定根本匹配不上）
  - **想要同样花纹**：在目标模型上用画衣间的整件填充+图案重画（按目标模型自己的 UV 生成，天然贴合，几秒完成）
  - wardrobe 新增 `testImportTexture(i, url)` 测试钩子（往任意部位槽导入可 fetch 的图片当贴图，e2e/实验用；桌面端 CSP connect-src 只有 self+live3d-model:，导图走 live3d-model:// 协议）；e2e 25 项回归全绿

- **v1.0.261130-3**（2026-11-30，画衣间去掉区块小标题·老金反馈「顶部那些文字没啥用」）
  - 删除面板内 8 个区块小标题（画哪里/工具/颜色/笔刷/图案花纹/质地/贴图预览/我的衣柜）——控件本就自解释，标题只占垂直空间；只留面板标题「👗 画衣间」+ ✕
  - 控件组之间改用细分隔线（`.wd-gap`）+ 留白区分，部位标签区加悬停提示说明用途；e2e 25 项全绿；CDP 截图 4 项视觉验收通过（无标题残留/分隔清晰/格纹装束正确/无布局破坏）

- **v1.0.261130-2**（2026-11-30，画衣间放大·老金反馈「太小了」）
  - **打开画衣间时桌面窗口自动放大**（380×600 → 约 2.1 倍宽，右下角原地锚定不超屏幕；✕ 关闭精确还原原窗口 rect）——面板和可画模型同时变大；手机网页本就全屏不受影响
  - 面板 300px→**348px**，控件整体放大一档（色点 26→32、图案图标 22→26、缩略图 42→52、字号 13→14，👗 钮 46→52）；手机竖屏底板 54→58vh
  - **模型不再被面板遮挡**：编辑中舞台 canvas 让出面板条（横屏让右侧、竖屏让底部）并自动重新取景到剩余区域
  - **部位标签区限高滚动**（AvatarSample 17 个材质不再把工具区推出首屏）——工具/色板/滑条/图案第一屏直达
  - 修一个反向 no-op guard（`win:wardrobeLayout` 判断写反导致扩窗永不执行）；e2e 扩到 **25 项全绿**（新增：开面板窗口变宽 ≥300px 大布局、关面板窗口精确还原）；CDP 截图 4 项视觉验收全过（模型完整无遮挡/条纹装束/工具区首屏/无重叠）

- **v1.0.261130-1**（2026-11-30，画衣间·老金需求「给桌宠换衣服」）
  - **👗 画衣间**：屏幕左侧 👗 圆钮进入——**直接在 3D 模型身上用鼠标/手指画衣服**（raycast 命中 → UV → 实时改材质贴图，所画即所穿），桌面端与手机网页端通用
  - 可自定：**颜色**（12 预设色板 + 拾色器）、**图案花纹**（条纹/圆点/格纹/星星/爱心/小花，画笔与整件填充通用）、**质地**（布纹/皮革/亮片低透明叠加）、**笔刷粗细/浓淡**、**画笔/橡皮/整件填充**三工具；橡皮=恢复原贴图像素，整件填充用 `source-atop` 保留透明镂空（裙摆开衩不会被涂死）
  - **部位自选**：按材质名自动识别衣服部位（CLOTH/上衣/裙/鞋…默认勾选，脸/眼/发/皮肤默认保护），MToon 描边 `(Outline)` 材质自动排除（画了也不显示）
  - **衣柜**：画好的衣服起名存进 IndexedDB（贴图 WebP/PNG + 缩略图），列表可**穿上/脱下/编辑（穿上继续画）/删除**；同名保存自动覆盖；重载模型/重启 app 自动重穿当时的衣服（穿着状态记 localStorage）
  - 撤销/重做（每笔快照，10 步）、「恢复原样」一键还原；画画期间桌宠手势（戳/拖窗/转身/眼神跟随）自动挂起，面板关闭即恢复；桌面端 FAB/面板并入点击穿透交互区
  - 衣服**不跨设备漫游**（存各自浏览器本地，云版每家自己的衣柜）；云页面桌宠在别人家时 👗 钮自动隐藏
  - e2e 新增 `scripts/test-wardrobe.mjs`（真起 Electron + CDP 驱动）：贴图画笔/贴图替换/撤销重做/DOM 事件链路/存衣-穿-脱-删 22 项断言全绿；CDP 截图视觉验收（红条纹上衣+蓝圆点裙+黄色爱心笔刷均正确渲染）；配套加 `LIVE3D_USER_DATA_DIR` 环境变量让测试实例独立 userData（不再被单实例锁挡、也不干扰正在运行的桌宠）



- **v1.0.261129-5**（2026-11-29，荣耀手机显示问题加固）
  - **修复①（确定性 bug）**：去向背景显示的全屏 flex 居中 + overflow 组合在内容超高时**顶部被裁且滚不动**（串门记录多+屏幕矮即触发，荣耀手机实测复现路径）——内容改套 `.cloud-away-inner`（margin:auto 安全居中：矮时居中、高时正常滚动不裁切）
  - **加固②**：全站 5 处 `inset:` 简写全部补 top/right/bottom/left 长属性（Chromium<87 的荣耀/华为自带浏览器、微信 QQ 老内核会整个忽略简写——`#stage` 塌掉=黑屏无桌宠）；`.cloud-away` 同步补
  - 待确认：请荣耀手机用户回传截图（若还有问题，区分是布局乱=老内核其他特性缺失，还是仅顶部缺失=已修）；e2e 回归 zc 真址全绿

- **v1.0.261129-4**（2026-11-29，去向显示去面板化·老金反馈）
  - 桌宠不在时，「在谁家做客 + 串门记录 + 开着的家」**直接铺在页面背景上**（无面板边框/底色/毛玻璃），居中显示在原本桌宠站的位置，带柔和文字投影保证可读；pointer-events 穿透不挡页面手势；e2e 回归 zc 真址全绿

- **v1.0.261129-3**（2026-11-29，控制台改底部·老金反馈）
  - 5 个下拉按钮从左侧竖排改为**底部居中横排**（经典移动端工具栏位置，避开 iPhone 底部安全区），下拉列表改为**向上弹出**（bottom:100% 居中）；e2e 回归 zc 真址全绿

- **v1.0.261129-2**（2026-11-29，控制台改左侧竖排·老金反馈）
  - 5 个下拉按钮（模型/Actions/Dances/Idle/Emotions）从顶部横向排列改为**屏幕左侧中间纵向排列**（fixed 左缘垂直居中），下拉列表改为**向右弹出**（left:100%），不再遮桌宠上方；顶部条只剩角落两钮（接回家/送回云之家）+ 在别人家时的去向卡片
  - e2e 回归 zc 真址全绿（隐藏/恢复断言改为查 .cloud-console 的 hidden 类——display:none 的元素仍会被 querySelectorAll 数到，旧断言会误报）；测试脚本一次 sed 抢写坏行的乌龙已修

- **v1.0.261129-1**（2026-11-29，扫码窗口加云版二维码·老金需求）
  - 扫码窗口（托盘打开）在原局域网/隧道大码下方新增**云版二维码小卡**——固定地址 `https://zc.leige.online/`，无需同一 Wi-Fi、电脑关机也能玩；局域网服务没开时该窗口也能弹出（云码不依赖服务）；窗口加高 560→760 并放开拉高
  - 便携包同步重打 `dist/ai-live3d-portable-v1.0.261129-1.zip`（183MB，355 条目，python 核验 lan.js 含云码逻辑）；make-portable.bat 出现过一次 Compress-Archive 假成功（打印 Done 但无文件），直接跑 PS 命令正常——后续遇到再查

- **便携包瘦身（2026-11-28 晚）**：`make-portable.bat` 重排——src/ 只留 index.html+styles.css（.js 源码零打包，逻辑全在 bundle.js）、内部 README.md 换成给朋友的中文 USAGE.txt（assets/portable-usage.txt，bat 保持纯 ASCII——顺带修掉一个 UTF-8 em-dash 注释导致的 cmd 解析乱码）；v33 实测 183MB 压缩/355 条目/5 模型/126 动画，python zipfile 全量核验

- **v1.0.261128-33**（2026-11-28，云页面 UI 重排·老金四条反馈）
  - **左上角/右上角常驻角落按钮**：左「🐾 接回家」（云之家自由态可用，被持有即禁用）/ 右「☁️ 送回云之家」（我持有才可用，其他状态禁用）——始终显示、带 2s 防抖冷却
  - **桌宠在别人家 → 常显去向**（无需任何点击）：顶部居中卡片「🐾 在「XX」家做客 · N 分钟」+ 串门记录 + 开着的家名单；桌宠回来自动切回控制台
  - **桌宠在自己家/云之家 → 常驻控制台**：桌宠上方一排 **5 个下拉按钮**（模型 / Actions / Dances / Idle / Emotions，即动画分组），点击弹下拉列表（当前项高亮、按钮下实时显示当前选择），选完即收；Emotions ~90 项可滚动
  - **删除 🏠 去向按钮和右下角 ☰ 控制台大按钮**：云页面 dock 整个消失，全屏只剩桌宠 + 顶部条；**局域网直连页保持原样**（dock+面板是那边的唯一控制台）
  - 实现：`cloud-roam-ui.js` 重写（角落按钮 + 模式切换的 center 区：控制台构建一次防下拉被 5s 状态刷新打断 / 去向区随状态刷新时长）、`app.js` 云页面改挂 cloud UI 不再建 web-picker、styles 全套 `.cloud-*`（旧 `.roam-sheet` 系列清除）
  - e2e 全绿（zc 真址）：自由态 5 下拉 ✔ → A 接走（B 收起+常显做客+历史+**控制台正确隐藏**）✔ → 送回（B 回归+**5 下拉恢复**）→ 杀持有者 → 快速自动回云 ✔；无头环境 WebGL 截图不出图（已知限制），视觉待真机验收
- **v1.0.261128-32**（2026-11-28，云漫游体验打磨·老金三条反馈）
  - **回云提速到秒级**（原 ~15s 太慢）：心跳 20s→5s、在线判定 TTL 60s→12s、轮询 10s→5s、复核 5s→2s，另加**离场标记**——关页面/手机切后台（`pagehide`/`visibilitychange`）立即写 `lastSeen=1` 下线、切回前台立即心跳上线，持有者离场后桌宠通常 **~7s 内回云之家**（e2e 实测 40s 窗口内稳定回收）
  - **桌宠不在家时「去向列表」直接常显**（不用点 🏠）：页面加载时若桌宠在别人家即自动弹出面板；桌宠回来自动收起；用户手动关过则尊重选择、直到持有者变化才重新自动弹
  - **云页面删除 📱/🖥 旧漫游按钮**（PC 时代的手机⇄电脑切换，云漫游已取代）：dock 精简为 🏠+☰ 两钮；**局域网直连页保留**（那边 PC 漫游仍是主角）
  - e2e 全绿（zc 公网真址）：自由态→A 接走（B 收起+面板+历史）→A 送回（B 回归+时长）→A 再接走后杀进程→**自动回云 ✔**；过程插曲=同版本重部署缓存盲区又咬一次（v31 的 sed 未生效而链路继续跑了旧号），**已改分步部署+每步 grep 验证**
- **v1.0.261128-31**（2026-11-28，云漫游第一档）
  - **桌宠云漫游（任意浏览器间串门，老金需求：朋友间"抢桌宠回家养"）**：云文档新增 `holder`（现在谁家）+ `visits`（串门史，留最近 30 条）+ 心跳集合 `pet_homes`（谁开着浏览器）；**状态机**——「云之家」（自由状态，人人可见）→ 某家「接桌宠回家」（跑入动画独占，其他页面收起桌宠并自动弹出「桌宠去向」面板）→「送回云之家」或持有者关页面 ~15s 后自动回云（谁先发现谁写，幂等）
  - **「桌宠去向」面板（🏠 dock 按钮）**：现在在哪/做了多久（离线会标注"马上回云之家"）、串门记录（哪家·几点到几点·时长，最新在上）、开着的家（在线名单 + 持有中/等待中/你自己）；**首次打开弹窗起名**（"这是谁的家"，localStorage 持久，只问一次）
  - **实现**：`src/sync/cloud.js`（holder 协议 + 心跳/轮询 presence + 自动回云）、`src/cloud-roam-ui.js`（起名弹窗 + 去向面板 + 自动弹出）、`platform.js` 暴露 `adoptPet/releasePet/onRoamState/getRoamState/renameHome`；进出动画复用现有 `onRoam`（'enter'/'exit'）路径——app.js 零改动
  - **排错记（血泪，全记实锤）**：①双 realtime watch 共用一条 WS 会互相 INIT 超时（`wsclient.send timedout` 级联）→ presence 改**10s 轮询查询**，watch 只留 pet_state 一个；②自动回云的 5s 定时器按**过期 lastDoc** 判定会把刚发生的领养覆盖回 null → 三重修复：领养清自身定时器 + 可见性转换清定时器 + 定时器触发前**重读文档校验 holder 未变**；③SDK watch 偶发丢事件（"nextevent ignored"）→ 轮询顺带拉文档做**看门狗对账**（10s 内必收敛）；④UI 动作加 **2s 冷却**（防任何快速连击翻转状态）；⑤**同版本号重复部署 = `?v=` 缓存穿透失效**（CF/TCB 按 URL 缓存，URL 不变就永远旧字节）——**今后每次部署必须 bump 版本号**；⑥worker 对 HTML 加源站 cache-bust（`?_=` 时间戳）防 TCB 边缘缓存旧页面
  - **验证状态**：本地双浏览器全链路（真云数据库）多次稳定 PASS（起名→presence→领养→对端收起+面板→释放→对端回归→历史带时长）；zc 公网址完整 e2e PASS 过一轮；后续 zc 复测被当晚本机 DNS/Edge headless 环境抖动阻断（TCB 源站与 zc 均 200 正常），**待老金真机验收**
  - 已知边界：真人 2s 内连点"接/送"会被冷却吞掉第二次（防抖设计）；持有者页面退到后台久了（手机浏览器冻结定时器）桌宠会自动回云之家——重新打开再接即可
- **v1.0.261128-14**（2026-11-28）
  - **加载提速 15~25 倍（老金实测反馈"加载太慢了"）**：大文件改为**浏览器直连腾讯云源站**（`cdn-config.js` 新增 `assetOrigin`）——15MB 模型经 CF 边缘 20~45s，直连 TCB 国内边缘实测 **1.7s**、bundle 2.5MB **0.6s**、styles 0.4s，页面壳仍走 `zc.leige.online` 保持干净域名；浏览器 performance entries 全程实测（新增 `scripts/cdp-speed.mjs` 资源计时探针）
  - **可行性实证（直连为什么不会吃到「风险提醒」）**：对源站做头矩阵实验——`Sec-Fetch-Dest: document/navigate`（地址栏导航）才触发拦截，而页面 `fetch()`（`Sec-Fetch-Dest: empty`）和 `<script src>`（`Dest: script`）均 200；且 TCB 静态托管对带 Origin 的请求回**动态 CORS 准许**（`access-control-allow-origin` 回显来源域），跨域 fetch 模型畅通
  - **全链改动**：①`build-cdn-site.mjs`——index.html 的 bundle/styles 直指源站（`?v=` 版本化）、CSP `script-src/style-src` 加入源站、`cdn-config.js` 内置**捕获阶段资源错误回退 shim**（CSP 禁内联 onerror，脚本/样式加载失败自动换同源 CF 路径重载）；②`platform.js`——assets.json 目录与 WS/云推送条目的模型/动画 URL 统一重写为源站 + `fallbackUrl` 同源备用；③`app.js`——loadModel/loadAnimation/playOnce 失败一次后改走 `fallbackUrl` 重试；④`sw.js`——大二进制旁路规则兼容跨域 `/pet/models/` 路径（iOS WebKit SW 怪癖防线不破）；⑤zc-worker——js/css 纳入边缘缓存 1 天（此前漏了，每次刷新都白拉 2.5MB bundle）
  - 回归：`zc.leige.online` 双设备云同步 PASS（A 换模 → B 收敛）；本机 DNS 负缓存已消散，域名解析恢复正常
- **v1.0.261128-13**（2026-11-28）
  - **`https://zc.leige.online/` 正式上线（零人工：老金说"你能做就全帮我做"）**：改走 Cloudflare Worker 反代路线（`cloud/zc-worker/`，wrangler 自定义域名自动配 DNS+证书，同 `dl.leige.online` 机制）——`zc.leige.online/*` → CloudBase 静态托管 `/pet/*`（`/` 重写到 `/pet/`、`/pet/...` 直通兼容页内绝对路径），内容仍全在腾讯云，源站域名不出现在页面里；**同时恢复 `old.leige.online` 原绑定+路由**（cert bs0jUrE9 + `/`、`/eldercare` → SCF eldercare，实测 200），eldercare 零影响，TCB 自定义域名名额回到被 old 占用的原状
  - **Worker 排错三部曲（腾讯测试域名的浏览器敌对行为，逐个实证定位）**：①转发原始请求头时浏览器访问吃到「风险提醒」→ 定位到 **Sec-Fetch-\* 头触发**（curl 带 UA 仍 200，UA 无辜）；②剥到最小头集后页面空白 → 源站对无 Accept 请求回 **`Content-Disposition: attachment`**（浏览器当下载不渲染）；③终版=**头白名单转发**（accept/accept-language/range/if-none-match/if-modified-since/user-agent）+ **响应删 Content-Disposition** + html 补 charset——此后浏览器正常渲染；**Accept-Encoding 千万别手动设**（Workers 透明解压会被破坏，实测页面空白）
  - **缓存策略**：png/ico/字体边缘缓存 1 天、vrm/vrma 10 分钟、bundle/styles（自带 ?v=）1 天、json/html 一律 no-store（保证部署即时可见+live.json 新鲜）；CF 免费版缓存按边缘节点隔离（国内不同请求落不同 PoP 各自冷启），15MB 模型**首载 20~45s、同节点二次秒下**——若日后要国内极速，回头走 TCB 直接绑域名（需控制台签证书，见 v12 记录），Worker 路线优先保「全自动、零维护」
  - **实测（公网真地址双设备）**：`https://zc.leige.online/` 匿名登录+watch 连接 ✔ → A 页换模型 → 云文档更新 → B 页跟随收敛 ✔（测试超时从 25s 放宽到 90s 适配 CF 首载节奏）；`test-cloud-sync.mjs` 修 catch 块作用域 bug（A/B 提升到外层，失败时控制台转储才真正打印）
  - **已知非问题**：新建 DNS 记录在部分本地解析器（114DNS）有负缓存残留，本机浏览器间歇「无法访问」——强制 IP 直连 200、阿里 DNS 解析正常、Worker/证书/绑定 API 确认无恙，负缓存消散（分钟~小时级）自然恢复；真实用户（手机网络）无此历史查询不受影响
  - 账内发现：leige.online 子域家族已在 CF Workers 上（mail/pet/www/game/studio/easy/k/dl/yu），zc-pet 是最新成员
- **v1.0.261128-12**（2026-11-28）
  - **云版桌宠彻底无电脑（跨设备同步上云）**：新增云同步通道 `src/sync/cloud.js`——CDN 页匿名登录 CloudBase，`watch` 实时数据库共享文档 `pet_state/global`，任何设备在控制台换模型/换待机动画即写文档，**所有打开链接的设备实时跟随**（电脑开不开机都行）；本地选择先立即生效再上行（沿用 v11 的本地优先架构），PC WebSocket 通道保留为「电脑在线」快车道（漫游移交/`--play` 等仍走隧道），云通道是永在线主干——两通道 fan-in 到同一组回调，app.js 按 basename 去重天然防环
  - **云端一次性配置**（一次性，已全部就位）：集合 `pet_state`（CLI `db nosql execute` 建）+ 权限规则 `{"read": true, "write": true}`（API `ModifySafeRule`，AclTag=CUSTOM——匿名可读写；READWRITE 等简单标签不含「所有用户可写」）；匿名登录环境默认可用；`@cloudbase/js-sdk@3.11.2` 以子路径 `app/auth/database/realtime` 按需动态 import（仅 CDN 页加载，桌面/LAN bundle 不背这 ~250KB）
  - **踩坑记录（js-sdk v3）**：①文档 watch 必须动态 import `@cloudbase/js-sdk/realtime`（它给 database 注入 wsClientClass，否则报 "to use realtime you must import realtime module first"）；②watch 回调是 `onChange/onError`（v1 的 `onSnapshot` 已改名）；③子路径模块 import 即自注册组件，手动 `registerAuth/registerDatabase/registerRealtime` 反而报 "Duplicate component"（已删）；④`doc('global').watch()` 自带 `_id` 查询比 `where().watch()` 干净
  - **同步协议细节**：文档字段 `{model, animation, play:{name,ts,from}, ts, from}`（basename-only，页面按自己的 assets 目录解析 URL）；diff 派发（快照只发变化字段）；`from`+`ts` 去重自己的一次性 `play` 回声；PC 在线时 WS 通道收到的 `play` 广播会转发写云（云通道设备也能跳）；快照早于订阅注册到达的竞态用 300ms 后 `replay()` 补播；PC 离线时 WS 通道不再傻连（webWsUrl 返回 null），30s 慢轮询 live.json 等电脑上线/隧道换 URL 自动重连
  - **实测（双无头 Edge = 两台独立设备，本地静态 + 真 TCB 云端）**：双端匿名登录 + watch 连接 ✔ → A 页点换模型 → 云文档更新 → **B 页 3s 内实时跟随收敛** ✔ → B 重开页吃到初始快照收敛到共享状态 ✔；权限规则生效前匿名写被静默拒绝（DB 文档停留 init 态）排查定位 ✔
  - **域名迁移进行中（目标 `https://zc.leige.online/`，老金拍板 TCB 直接换绑）**：TCB 个人版限 1 个自定义域名，已解绑 `old.leige.online`（eldercare 应用失去该入口，改走默认域名 `https://ajmj-d2g1eishpbe7677fe-1301305388.ap-shanghai.app.tcloudbase.com/eldercare`）；**卡点**：现有证书都是单域名（old/裸域），zc 需新签免费证书，而 CLI 票据无 `ssl:ApplyCertificate` 权限——需老金在腾讯云 SSL 控制台申请 zc 免费证书（DNS 验证 TXT 记录加到 Cloudflare）+ CF 加 CNAME 后，其余（绑域名/加路由 `/`→重写 `/pet`、`/pet` 直通/安全域名/验证）全部 CLI 自动完成；**发现**：tcloudbaseapp 默认测试域名对浏览器弹「风险提醒」确认页（curl 无 UA 拦截不触发）——这正是换自定义域名的又一理由
  - 测试工具沉淀：`scripts/test-cloud-sync.mjs`（双浏览器云同步端到端：A 点选 → B 收敛断言 + 失败时双端控制台转储）、`scripts/cdp-diag.mjs`（单页 CDP 诊断：标题/CDN 配置/脚本清单/全量控制台）
- **v1.0.261128-11**（2026-11-28）
  - **CDN 页离线可玩（电脑关机也能完整玩）**：手机端控制台的换模型/换待机动画改为**本地立即生效 + 在线则同步**（picker 回调重构为 `onPickModel/onPickAnimation` 注入 app.js：先本地 `loadModel/loadAnimation`，再 `setModelRemote/setAnimationRemote` 上行；广播回传按 basename 去重不重载）——CDN 页本身就是完整单机播放器，朋友拿固定链接随时可玩，**你电脑开不开机都行**；电脑在线时选择同步全端、漫游移交可用
  - 实测：关隧道（live.json 自动去 tunnelUrl）→ CDN 页纯本地从 AvatarSample_A 切到 Seed-san（chip 移动、无报错）；开隧道 → live.json 自动带新 tunnelUrl → 页面重连 WS、勾选收敛到桌面当前模型；`live.json` 双向自动更新（开/关隧道均验证）
- **v1.0.261128-10**（2026-11-28）
  - **CDN 正式上线腾讯云 CloudBase（环境 `ajmj-d2g1eishpbe7677fe`）**：桌宠手机页固定地址 **`https://ajmj-d2g1eishpbe7677fe-1301305388.tcloudbaseapp.com/pet/`**——模型从 CDN 边缘加载（15MB 实测 **2.6s**，隧道直连 31~41s，提速 12 倍+）、固定域名固定 HTTPS（Android 可装全屏 PWA）；`live.json` 活地址由 PC 注册器（`main/tcb.js`）在 LAN/隧道变化时自动发布到 `/pet/live.json`（弃用云函数方案——静态 JSON + 同源拉取即可，零函数零数据库）；`@cloudbase/cli` 装为 devDependency（`cloudbase login` 一次授权后 PC 自动发布）
  - **架构最终形**：`https 页面(CDN)` → `live.json(CDN)` → `wss://隧道(电脑)`——HTTPS 页连 `ws://` 内网地址属混合内容必被拦，**远程同步只走隧道**；同一 Wi-Fi 场景请继续用电脑直连页 `http://<ip>:31790`（功能最全）
  - **修复链**（部署过程逐个踩掉）：①git-bash 把 `/` 云路径参数转义成 `C:/Program Files/Git/`（部署一律 `MSYS_NO_PATHCONV=1`）；②Node 20 `spawn('.cmd')` 无 `shell:true` 直接失败（改 `spawn('node', [cli入口.js])`）；③状态推送的模型 URL 是根相对、CDN 页在 `/pet/` 下 404（platform.js `cdnEntry` 重写到 CDN 前缀）；④TCB 静态托管自带缓存 TTL 导致旧 bundle 复活（html 资源引用带 `?v=版本号`、live.json/assets.json 拉取带时间戳）
  - **⚠ 事故记录与修复**：部署时一度把站点传到托管**根目录，覆盖了同环境已有项目「小智云端语音对话」的 `index.html`**——已即时止损：根目录我的全部杂物与被转义路径删除、桌宠部署固定在 `/pet/` 子目录永不碰根、小智首页按标准 Vite 结构重建（引用其幸存的 `assets/index-uA8VlgrN.js` 等原文件，title/viewport/theme-color 依缓存快照）；**待老金打开根域名验收小智功能**，若重建页与原版有差异（原文件仅存浏览器缓存前 300 字节），需从小智项目源码重新部署一次
  - 实测：CDN 页 `/pet/` 全链路——资产秒下（bundle 1MB/1s、模型 15MB/2.6s）→ live.json 发现电脑 → wss 隧道连回（hello）→ 自动跟随桌面模型（`curChip: avatarsample b`、无报错面板）
- **v1.0.261128-9**（2026-11-28）
  - **静态资产上腾讯云 CloudBase CDN（混合架构，本地已全链路验证）**：模型加载是公网链路瓶颈（家上行 ~3Mbps，11.5MB 需 31s），静态部分搬 CDN 后手机从腾讯云边缘秒下，活同步（WS 漫游/换模型）仍走隧道回家（KB 级消息无压力），还附送**固定域名 + 固定 HTTPS**（不再每次换 URL、Android PWA 稳定）
  - **新增组件**：`scripts/tcb/pet-hub/`（云函数：GET 返回活地址 / POST 注册，REG_SECRET 鉴权，数据库集合 pet_live）；`main/tcb.js`（PC 端注册器，读 `tcb-config.json`——gitignored，无配置则静默跳过）；`scripts/build-cdn-site.mjs`（编排 `dist/cdn/`：页面+bundle+样式+模型+动画+图标+PWA+`assets.json` 目录+`cdn-config.js` 运行时配置，CSP 换 CDN 版）；`scripts/test-cdn-local.mjs`（**本地端到端测试**：9990 假 hub + 9991 静态服务，无需腾讯云即可验证整套架构）
  - **渲染层 CDN 模式**（`platform.js`）：`window.__LIVE3D_CDN__` 标记——列表回退 `assets.json` 目录、活地址经 hub 发现（隧道优先、LAN 回退、AbortSignal 3s 超时）、无 hub 时 standalone；LAN 直连模式完全不受影响
  - **排错记录（CSP 坑）**：主机通配符只认最左侧星号（`*.foo.com`），`ws://192.168.*:*` 是**非法语法会被静默拦截**（Edge 控制台才见 violation）；CDN 页 CSP 用方案通配 `https:/wss:` + `blob: data:`（three.js 贴图走 blob:，漏了会挡纹理）
  - 实测（本地 CDN 架构）：CDN 页从静态源加载全部资产（`v1.0.261128-9 cdn platform=web`、模型/动画/反应剪辑全过）→ hub 发现 PC → WS 连回真机（`hello #3/#5 Phone·gs3j`）→ 注册器推送落地（fake-hub 收到 lanUrls+版本）；**待老金 TCB 环境 ID 后一键部署真环境**
- **v1.0.261128-8**（2026-11-28）
  - **修复：公网链接 Error 1016（Origin DNS error，老金真机反馈）**——两因合一：①快速隧道**每次重启换新 URL**，旧链接必然 1016（打开的必须是当前地址，托盘 `Public link: xxx` 行实时显示）；②cloudflared 默认 QUIC 在国内易被重置导致连接器掉线——隧道参数加 **`--protocol http2`**（TLS 上的 HTTP/2，CN 网络下稳定得多）
  - 实测：http2 隧道新 URL `200 in 2.3s`；当前有效地址以托盘/扫码窗口为准
- **v1.0.261128-7**（2026-11-28）
  - **修复：iPhone 走公网链接「模型加载失败」**（老金真机反馈）——页面/API/bundle 均正常、仅 15MB 模型大文件传输挂，双管齐下：
    - **模型/动画请求绕过 Service Worker**（`sw.js` 对 `/models/`、`/animations/` 不再 `respondWith`）：WebKit 的 SW fetch 对大二进制响应有 Chrome 没有的怪癖，直连原生网络栈
    - **服务端 gzip**（`lan.js`，zlib level 6 + 按 mtime 缓存压缩结果、FIFO 上限 40 条）：模型 15MB→11.5MB（VRM 纹理已压缩，文本类资产压缩比更高），`Vary: Accept-Encoding`、md5 解压校验一致
    - **模型加载自动重试一次**（`app.js` loadModel 内层 try）：移动网络经隧道下载 30-40s 途中抖动不再直接报错
  - 实测：本机 gzip 下载 md5 与原文件一致；公网隧道模型 11.5MB/31s（原 15MB 需 ~41s，上行带宽 ~3Mbps 是硬瓶颈）；回归 step1/step2 通过；隧道已关（`[tunnel] stopped`）
  - 待老金 iPhone 复测确认；若仍失败，读取面板上「模型加载失败：」后面的具体错误文本回报
- **v1.0.261128-6**（2026-11-28）
  - **公网链接（借桌宠给外地朋友，代码已备好待启用）**：新增 `main/tunnel.js`——cloudflared 快速隧道把局域网服务暴露为 `https://*.trycloudflare.com` 公网地址（免费、无需账号/公网 IP/端口转发），朋友手机浏览器打开即玩（还顺便满足 Android PWA 的 HTTPS 要求）；托盘 `Public link (internet)` 开关 / CLI `--tunnel <on|off|toggle>`；开启后**扫码窗口主二维码自动切换为公网地址**；朋友页面作为普通漫游客户端出现在设备列表——「Send pet to phone」选他的手机、`--show` 召回，整套定向漫游机制直接复用；`wss://` 适配已在 roaming.js（https 页面自动切换）；关闭 LAN 时联动关闭隧道；退出前 `before-quit` 收掉进程
  - **依赖与安全**：需 cloudflared CLI（`winget install Cloudflare.cloudflared`；本机装于 `%LOCALAPPDATA%\Programs\cloudflared\cloudflared.exe` 2026.11.2——winget 下载超时/GitHub 被墙，经老金确认后走其镜像 `dl.leige.online` 下载）；快速隧道 URL 即凭据（运行期间公网可访问 models/animations），借完就关；`trycloudflare.com` 为官方免费临时隧道，重启换地址
  - 实测（老金授权后临时开隧道）：公网 HTTP 全通（`/` 302、`/api/version` 200、bundle 1.5MB 200）；**WS 漫游协议真穿 Cloudflare 边际**——`step1`（初始 state→换模型→定向移交 enter）与 `step2`（召回 exit）全过；`--tunnel off` 后日志 `[tunnel] stopped`、公网 530 不可达；期间持宠客户端断线的自动回家（`[roam] the phone holding the pet disconnected`）在公网链路上同样正确
  - **多手机定向漫游（老金需求：多台 iPhone 之间转来转去）**：每台手机获得身份（`hello` 携带 localStorage 持久化的 `Phone·xxxx` 名，电脑端选择器可区分）；「留在这里」**只发给点的那台**（`petLocation` = 手机 client id），其余手机瞬时收起副本——多台同屏不再分身；持有桌宠的手机断线 → 桌宠自动回家（按 id 精确判定）；托盘 `Send pet to phone` 在多台在线时弹**原生选择器**选目标；手机间可直接对转（A 的桌宠被 B 要走，无需先回电脑）
  - **修复：后台/被遮挡页面的跑出动画冻结**——浏览器对不可见页面暂停 rAF，桌宠永远跑不走；现在 `document.hidden` 时收到 exit 直接收起（跳过动画），真机上锁屏/切走的手机同样正确
  - 跨网络（不限同一局域网）方案：**Tailscale**（PC 与各 iPhone 各装一份、同一账号登录即组网，手机访问 `http://100.x.y.z:31790`，全部功能原样可用；Tailscale 网卡 IP 会自动出现在扫码窗口的候选地址里）；或自建公网中继（工程量大，未实现）
  - 实测：`test-lan-sync.mjs step4` 双客户端协议回归（B 要→A exit/B enter，A 要回→B exit/A enter）；双 Edge 真窗口双开——B 点📱后 B 页面有桌宠、A 页面只剩背景（CDP 合成截图视觉确认）、日志 `[roam] pet handed off to Phone·2vjm` 精确到设备名
- **v1.0.261128-4**（2026-11-28）
  - **手机端菜单交互修复（老金实测反馈）**：
    - **点外面自动关菜单**：控制台打开时全屏半透明遮罩（`.web-backdrop`，z-index 位于 dock 与面板之间），点遮罩/空白处/桌宠即收起；✕ 保留、Esc 兼容；选完模型也自动关（选动画保留方便连试）
    - **删除顶部「点此召回」胶囊条**：dock 常驻 📱 按钮已覆盖召回功能，胶囊条冗余——`web-recall` 元素/CSS/`setPetAway` API 整链路移除；桌宠在电脑上时手机端召回一律走 📱 按钮
  - 实测（CDP 真页面）：遮罩开/关、✕ 关、选模型自动关全通过；`.web-recall` 元素数 0；dock 三钮（📱/🖥/☰）就位
- **v1.0.261128-3**（2026-11-28）
  - **手机端 UI 精简（老金实测反馈四条）**：
    - **漫游按钮独立常驻**：「📱 留在这里」「🖥 送到电脑」从控制台移到右下角悬浮 dock（竖排三圆钮：📱 / 🖥 / ☰），随时可点不用开菜单
    - **任意角度旋转**：手机上**空白处横向拖动** = 连续旋转桌宠（0.45°/px，拖身体仍是移动位置），朝向实时同步到电脑和其它手机（`facing:report` 现在对称回传桌面渲染层）；控制台的固定角度五档按钮删除
    - **控制台大幅缩短**：漫游/朝向区块移出后，模型改**横向滑动药丸**（5 个不再占五行），126 个动画改**折叠分组**（默认收起只显示组名+数量，点按展开，筛选时自动展开匹配组）——菜单默认高度从约 2500px 缩到约 300px
    - **背景去盒子感**：深色渐变改柔和纵向过渡 + 脚下加淡舞台光晕（`body.web::after` 径向渐变），桌宠更像站在环境里而非窗口中；注意网页应用**无法悬浮在手机壁纸/桌面上**（iOS 沙箱限制，仅原生 App 可做系统级 overlay）；**今天更新前添加的主屏幕图标会以浏览器模式打开，删掉重新添加才全屏**
    - 修复：初始模型/动画的勾选高亮在控制台创建前错过 select 调用（picker 创建后补一次初始 select）
  - **排错记录（工具坑，非产品 bug）**：桌面端"看不见桌宠"为假象——① PowerShell `[ref]` 静态字段不回写导致窗口矩形读成 0×0；② GDI `CopyFromScreen` 抓不到 Electron 透明窗口的像素（抓到窗口后面的内容）。用 **CDP `Page.captureScreenshot`**（渲染器自合成）验证桌宠渲染正常；新增 `scripts/cdp-shot.mjs`（CDP 页面合成截图）、`scripts/check-pet-rect.ps1`（窗口矩形检查）
- **v1.0.261128-2**（2026-11-28）
  - **PWA 化（手机端去浏览器壳）**：`assets/manifest.webmanifest`（standalone/主题色/192+512 图标，含 maskable）+ `assets/sw.js`（网络直通的最小 service worker，桌宠天然依赖局域网 PC 无离线可缓存，SW 仅为满足安装条件）+ `index.html` iOS 元标签（`apple-mobile-web-app-capable`/status-bar/title/touch-icon）+ 渲染层 web 模式注册 SW；LAN 服务新增 `/manifest.webmanifest`、`/sw.js`、`/icon-{192,512}.png` 路由，图标由 `assets/icon.png` (256) LANCZOS 放缩生成
  - **效果分平台**：**iPhone**（Safari 分享 → 添加到主屏幕）＝真·独立全屏应用，无任何浏览器 UI（iOS 不要求 HTTPS）；**Android**（Chrome/Edge「安装」需 HTTPS，局域网 http 不满足）＝「添加到主屏幕」得到快捷方式，打开仍带地址栏——彻底去壳需打包真 APK（Capacitor 包同一套网页代码，需另装 Android SDK），按需再做
  - 实测：CDP 真浏览器确认 `swRegistered: true, swState: activated`、manifest 关联正确、四个新路由 200（MIME `application/manifest+json`/`image/png`）；桌面端 file:// 加载不受影响（缺 manifest 仅控制台警告）；iOS 真机表现待老金验收（元标签为 Apple 官方标准机制）
- **v1.0.261128-1**（2026-11-28）
  - **WebSocket 实时同步（四期第二片）**：LAN 服务新增 `/ws` 端点（`ws` 包，零传递依赖）——桌面端换模型/换待机动画/转身/`--play` 单次动作**实时广播到所有连接的手机**；滚轮转向经 `facing:report` 上行同步。协议见 `src/sync/roaming.js` 头注（`state`/`play`/`pick`/`roam` 四类消息，字段缺省=不变）
  - **手机端控制台**：网页右下角 ☰ 悬浮按钮打开「桌宠控制台」（`src/web-picker.js`）——漫游按钮 / 朝向五档 / 模型列表 / 126 个待机动画分组+实时筛选，**选择经 WS 上行到桌面应用后广播回传**，所有设备收敛到同一选择（勾选高亮跟随）；模型按 basename 去重防止回声重载
  - **真·漫游交接（PET_TRANSFER）**：托盘 `Send pet to phone` / 手机「留在这里」/「送到电脑」/ CLI `--show` 召回——源设备播**跑出动画**（0.9s ease-in 加速跑出左缘 + 前倾），目标设备播**跑入动画**（右缘 ease-out 跑入），桌面窗口随之隐藏/恢复。实现于 `viewer.petRoot` 中间层（animator 每帧写 `scene.position`，漫游位移独立走 `petRoot.position.x` 互不打架）；桌面跑完经 `roam:exited` IPC 回报（2.5s 超时兜底）；**最后一只手机断开时桌宠自动跑回电脑**；手机端收起时顶部出现「点此召回」胶囊条
  - 实测（CDP 驱动真 Edge 窗口当手机）：初始 state 推送→页面自动跟随桌面切到 AvatarSample_B；控制台点 Seed-san→桌面换模→广播回传→勾选移动；「留在这里」→桌面窗口隐藏+手机渲染桌宠；`--show` →手机收起+召回条出现+电脑恢复；WS 协议回归脚本 `scripts/test-lan-sync.mjs` 三步全过（含断线自动回家）；无头 Edge 的 virtual-time 与持续 rAF 互斥导致页面假死是**测试工具伪影**，真窗口全链路正常（此坑已在脚本注释记录）
  - 新增开发工具：`scripts/test-lan-sync.mjs`（假手机 WS 协议测试）、`scripts/cdp-eval.mjs`（往真页面注入 JS）、`scripts/shot-window.ps1`（按标题+进程名截窗口）

- **v1.0.261127-6**（2026-11-27）
  - **手机网页端（四期第一片）：桌宠跑进手机屏幕**——主进程内置局域网 HTTP 服务（`main/lan.js`，纯 `node:http` 零新框架依赖），把桌面端**同一份** `dist/bundle.js` 渲染层原样供给手机浏览器：`http://<电脑IP>:31790` 打开即见同款桌宠（默认模型自动加载 + 待机/反应动画全量可用），触摸交互原生兼容 Pointer Events（摸头滑动 / 拖动模型 / 戳 / 双击欢呼），网页模式自动切深色渐变背景（桌面透明窗口不受影响）
  - **API 与安全**：`/api/models`、`/api/animations`、`/api/version` 三个 JSON 接口（`src/platform.js` 浏览器分支自动 fetch，纯本地打开则降级文件选择）；静态文件仅白名单路由（index/styles/bundle），模型/动画目录按扩展名白名单 + basename 解析（实测路径穿越 `..%2F` 404、POST 405、白名单外 404）
  - **扫码配对**：托盘菜单新增 `LAN server (phone access)` 开关 + `Show QR code`；CLI `--lan <on|off|toggle>` / `--qr`（`--qr` 自动拉起服务）。QR 窗口由 `qrcode` 包生成 SVG（新增运行时依赖，缺包时降级为纯 URL 文本）；多网卡机器用 **UDP connect 路由探测**（不发包）把「能出网的网卡」IP 排首位——本机 3 个 IPv4 中实测选中 `192.168.3.27`（另两个是 VMware 虚拟网卡），其余 IP 列在二维码下方
  - **手机端适配**：viewport meta（禁缩放）、`touch-action: none` + `overscroll-behavior: none`（手势不被浏览器滚动劫持）、自研双击判定（`dblclick` 在移动浏览器不可靠，350ms/35px 内两次快速 tap = 欢呼，桌面行为不变）
  - 实测：无头 Edge 充当「假手机」加载 `http://127.0.0.1:31790`——`body.web` 生效、three.js r170 WebGL 建立、**15MB VRM 经 HTTP 下载加载成功**（设置面板隐藏即模型就绪）；CLI 全命令（`--lan off` 连接拒断 → `--qr` 自动重启服务 → `--lan toggle` 循环）、chromium argv 重排后 `--lan ... off` 仍正确配对；QR 页面渲染视觉验证（二维码/URL/深色卡片）；桌面端冷启动/`--play` 无回归
  - 遗留（四期下一片）：WebSocket 状态同步（`src/sync/roaming.js` 的 `PET_TRANSFER` 跑出/跑进迁移动画）、手机端换模型/换动画的页面内选择器

- **v1.0.261127-5**（2026-11-27）
  - **移除摄像头动捕功能**（用户决策）：v19 引入的「MediaPipe Pose 摄像头动捕」经两轮实测调优（VRM0 朝向系修复后）手臂姿态仍不自然，按老金要求整体下架——删除 `src/core/mocap.js`、`src/preview{.html,.js}`（骨骼预览窗）、`scripts/test-mocap-solver.mjs`、`assets/mediapipe/`（wasm+模型 24MB）、`@mediapipe/tasks-vision` 依赖；右键菜单 Camera Mocap/Mirror/Skeleton View/Camera 区块、CLI `--mocap`/`--camera`、全部 `mocap:*` IPC、`$app/` 协议前缀、media 权限放行、CSP wasm/media 项、动捕徽标一并还原。`VRMAPlayer.play()` 保留 fadeIn 起播改进（通用体验优化，与摄像头无关）。代码完整保留在 git 历史（v1.0.261126-19 ~ v1.0.261127-4），日后想恢复 `git revert` 即可
  - 实测：重建后冷启动正常（模型/待机/反应动画加载、单窗口、无摄像头占用、无 mocap 日志）
- **v1.0.261127-4**（2026-11-27）
  - 修复：**VRM 0.x 模型动捕前后/左右全反**（用户实测「双手在身前，桌宠总放身后」）——根因：`VRMUtils.rotateVRM0` 的 180° 校正写在 `vrm.scene.rotation` 上，**永远到不了骨骼局部空间**；VRM 0.x 模型（AvatarSample 系默认模型）的 normalized 骨骼静息帧实为「面朝 $-Z$、左手 $-X$」，而解算器按 VRM1 惯例（面朝 $+Z$、左手 $+X$）映射追踪方向 → 一切含前后/左右分量的目标全部镜像：手臂前伸变背后、左右手互换。修复：`attach()` 按 `vrm.meta.metaVersion === '0'`（与 rotateVRM0 同款判定）设朝向符号 `orient`，地标映射改为 `scene.x = ±orient·mp.x`（随镜像）、`scene.z = -orient·mp.z`；换模型自动重映射；attach 落日志 `model frame: VRM0/VRM1`；躯干/蹲起不受影响（纯 y 分量，此前也正因此只有四肢前后错）
  - **预览窗口改纯骨骼视图**：不再显示摄像头画面（用户要求）——预览页彻底移除 `<video>` 与第二路 `getUserMedia`（预览零摄像头占用，`media` 权限、选摄像头同步、`pagehide` 释放逻辑一并删除；`setMocapCamera` 不再向预览窗广播），深色底（#15171c）+ 4:3 letterbox 骨骼绘制（镜像 X 与桌宠镜像模式一致），线宽/关节点半径随窗口尺寸自适应
  - 验证：解算器回归测试全过（mock 无 meta 走 VRM1 分支不变）；重启实例日志确认 `model frame: VRM0 (-Z front, mirrored mapping)` 生效；预览窗口截图视觉确认纯深色背景无摄像头画面、状态条「未检测到人体」正常；**前后方向修复需真人上镜验收**（当前默认模型 AvatarSample_A 即 VRM0）
- **v1.0.261127-3**（2026-11-27）
  - **摄像头选择器**：此前动捕写死系统默认摄像头（本机 3 个视频设备时会开错）。右键菜单 mocap 区块新增 `Camera` 子菜单——`Default (auto)` + 枚举出的 videoinput 设备列表（勾选单选；设备标签需 Chromium 授予过媒体权限后才可见，故首次动捕启动后列表才填充，未启动时显示提示项）；热插拔监听 `devicechange` 自动刷新菜单
  - **切换即生效 + 持久化**：菜单或 CLI `--camera <名称子串>` 选择后——追踪流实时重开（landmarker 不重建，`deviceId: {exact}` 打开，选定设备失效自动回退默认并同步状态）、预览窗口显示流同步重开（预览永远与追踪同一摄像头）、选择写入 `%APPDATA%/ai-live3d/mocap-camera.json` 跨重启生效（渲染层启动时 `getMocapCamera` 恢复）；CLI 匹配规则 = 设备标签忽略大小写子串（如 `--camera integrated`、`--camera 4k`、`--camera obs`），`default/auto/none` 恢复默认，未匹配落 `[cmd]` 日志并列出已知设备
  - 实测：枚举上报 `4K AutoFocus Webcam | Integrated Camera | OBS Virtual Camera` 三设备；`--camera integrated` 切换 → 渲染层流重开 + 持久化文件落盘；`--camera default` 恢复；解算器回归测试全过。注：验证时重启了正在运行的旧构建实例（新构建需重启生效）
- **v1.0.261127-2**（2026-11-27）
  - **动捕骨骼预览窗口**：动捕开启时自动弹出置顶小窗「动捕预览 · Mocap Skeleton」（400×330，可缩放），显示摄像头画面 + 半透明暗色遮罩 + 叠加绘制的 33 关键点骨骼（MediaPipe 经典样式：青色骨连线、白色关节点、可见度 <0.55 关节转红、<0.25 不画），镜像显示与桌宠镜像模式一致；左下角状态条显示「● 跟踪中 · N/s」/「未检测到人体」（1.5s 无数据判定丢失）；关闭动捕窗口自动收起
  - **数据通路零侵入**：追踪渲染层把**归一化图像坐标**关键点（与摄像头画面几何一致，区别于解算器用的世界坐标）按检测帧率经 `mocap:landmarks` IPC → 主进程转发 → 预览窗口（Float32Array(99) 结构化克隆，~1KB×30/s，无像素传输）；预览窗口自开一路**仅显示用**摄像头流（不参与推理，视频帧不走 IPC，追踪管线完全不受影响），第二路流打开失败时退化为纯黑底骨骼显示
  - **交互**：右键菜单 mocap 区块新增 `Skeleton View` 勾选项（仅动捕运行时可用，勾选=窗口开着）；直接点窗口 X 关闭只收窗口不停动捕，下次动捕启动仍会自动弹出；`pagehide` 时释放预览流摄像头
  - 构建：`npm run build` 现产出双 bundle（`dist/bundle.js` + `dist/preview-bundle.js`，后者复用 `@mediapipe/tasks-vision` 的 `POSE_CONNECTIONS` 骨架拓扑免硬编码）；`make-portable.bat` 同步补拷 preview-bundle.js
  - 实测：`--mocap on` 冷启动 → 预览窗口自动弹出（Win32 枚举确认 + 截图视觉验证：摄像头画面/暗色遮罩/「未检测到人体」状态条均在，摄像头前无人故无骨骼线——骨骼渲染待真人上镜验收）；`--mocap off` → 窗口自动关闭；`--quit` 干净退出
- **v1.0.261127-1**（2026-11-27）
  - 修复：**默认启动背对用户**——v14 把 `updateFacing` 的旋转目标改到 `vrm.scene.rotation.y` 后，每帧把 `VRMUtils.rotateVRM0` 写在那里的 π 校正（VRM 0.x 模型朝 -Z，需 +180° 才面向摄像头；默认启动模型 AvatarSample_A 即 VRM 0.x）直接覆盖成 `facing.current`（默认 0），校正失效 → 背对。VRM 1.0 模型（如 Seed-san）本就无校正不受影响，此前混测未暴露
  - 修复方式：`viewer.setBaseYaw()` 在 `loadVRM` 的 `rotateVRM0` 之后记录基准朝向，`updateFacing` 改为 `baseYaw + facing.current` 叠加合成（转台语义不变：0 = 正面、180 = 背面，滚轮/`--facing` 均在其上叠加）；换模型时 `baseYaw` 随新模型重取
  - 验证：Win32 `GetWindowRect` 定位窗口物理矩形截图（首跑用工作区 DIP 坐标换算被 DPI 缩放带偏截到了背景编辑器，改按句柄取物理矩形），视觉模型确认**正脸朝向观察者**（可见眼睛/微笑/领结）
- **v1.0.261126-19**（2026-11-26）
  - **摄像头身体动捕（Camera Mocap）**：桌宠实时模仿摄像头前你的身体动作——躯干倾斜、头颈转动、双臂/手肘、双腿/膝盖（可见时）逐段跟随， hips 高度经站立基准校准后整体下沉/上移（蹲下/起跳）。新增 `src/core/mocap.js`（~450 行）：MediaPipe `PoseLandmarker`（`@mediapipe/tasks-vision` 1.2.3，GPU delegate 失败自动回退 CPU）跑 VIDEO 模式，取 `worldLandmarks`（米制 3D 关节点）→ EMA 平滑 → 映射进 VRM 场景空间（**镜像模式**默认开：桌宠 = 你的镜面影像；右键菜单 `Mirror Mode` 可切同侧模仿）
  - **重定向解算器（aim solver）**：不依赖 Kalidokit，方向约定全部从实际骨架测量——attach 时按 normalized 骨架的 T-pose 静息位置计算每根骨骼的静息指向，每帧用「父级当前坐标系下 setFromUnitVectors(静息方向 → 追踪方向)」逐骨骼解算（按层级顺序累积父级旋转，与 A_POSE 手臂正负号等经验约定无关）；躯干倾角按同一场景轴拆 35/35/30 分配到 hips/spine/chest（同轴分角精确合成，总倾角钳制 0.5 rad）；头部用完整正交基（Y=颈向、Z=鼻-耳中点面朝向）捕捉偏航/俯仰/侧倾；四肢逐段独立 cap（臂 2.7 / 腿 1.35 / 颈 0.55 rad）；关键点可见度 <0.55 的肢体按置信度淡出到自然下垂，不冻结
  - **资源与加载路径**：`assets/mediapipe/`（`wasm/vision_wasm_internal.{js,wasm}` + `pose_landmarker_full.task` 9.4MB，从 storage.googleapis.com 断点续传下载，入 git）；wasm loader 走相对 file:// URL（`<script>` 同源加载），.task 模型走 `live3d-model://` 协议（新增 `$app/` 前缀按应用根解析相对路径，renderer 不必知道绝对路径）；CSP `script-src` 增 `'wasm-unsafe-eval'`、新增 `media-src`；主进程 `setPermissionRequestHandler/CheckHandler` 自动放行 `media` 权限（透明窗口没有 Chromium 原生提示 UI）
  - **与动画系统互斥整合**：`Animator` 新增动捕独占分支（眨眼层保留叠加），`beginMocap()/endMocap()` 干净进出（打断反应动画、VRMA 停止/淡入恢复——`VRMAPlayer.play()` 改为 fadeIn 起播消除姿态跳变）；动捕期间 poke/双击欢呼/摸头/`--play`/换待机动画全部让位不抢骨骼，拖拽移动窗口仍可用（动捕跟随不受影响）；换模型自动重建动捕 rig（`mocap.attach(vrm)`）持续跟踪
  - **控制入口三合一**：右键菜单新增 `Camera Mocap`（勾选 = 实际运行态）+ `Mirror Mode`；CLI `--mocap <on|off|toggle>`（复用 second-instance 通道）；窗口右上角红色「🎥 动捕中」徽标（点击关闭，已并入点击穿透交互区域）。摄像头启动失败（无摄像头/权限拒绝）弹面板提示 6 秒自动隐藏并回报关闭态
  - **解算器数学自测**：`scripts/test-mocap-solver.mjs`（`npm run test:mocap`，esbuild 转 ESM 后 node 运行）——合成 T-pose 骨架 + 注入合成关节点，断言每根驱动骨骼的**世界指向**收敛到追踪向量：T-pose/举臂 45°/手臂前伸/躯干倾斜合成/头部偏航 10 项全部通过（误差 ≤0.1°，躯干首跑失败为测试数据构造错误，修正后 0.0°）
  - 实测：`electron . --mocap on` 冷启动全链路通过（argv 抗重排解析 → 摄像头 640×480 → wasm+模型加载 → GPU delegate → `tracking started`），`--quit` 干净退出无渲染层报错；动作跟随质量需真人上镜验收（1.5m 画幅、上半身入镜即可，腿不可见时自动下垂）
- **v1.0.261126-18**（2026-11-26）
  - **便携包分发**：新增 `scripts\make-portable.bat`——构建 renderer → 暂存精简运行时（主进程只依赖 electron 自带 Node，`three`/`@pixiv/*` 已打进 `dist/bundle.js`，运行时仅需 `node_modules\electron\dist` 二进制）→ Compress-Archive 压缩，产出 `dist\ai-live3d-portable-<版本>.zip`（实测 174MB）。**收件人无需安装 Node.js，解压双击 `start-pet.bat` 即用**，CLI 遥控命令同样可用；已按「清空 PATH 模拟无 Node 机器」实测：冷启动、`--play`、`--quit` 全通过。注意：便携包与本仓库实例同名 `ai-live3d`，同机同时只能跑一个（单实例锁互抢）；zip 含第三方模型/动画素材，公开分发前需确认素材许可（VRoid/pixiv 示例模型、SillyTavern 生态动捕转换件）
  - 默认待机动画改为 `dance_2.vrma`（`DEFAULT_ANIMATION` 常量，文件缺失时回退 `animations/` 排序第一个）
  - 右键菜单移除 `Facing` 区块（滚轮悬停转向已覆盖该功能，五档菜单冗余）；CLI `--facing` 命令保留
  - 打包脚本坑位记录：`findstr "APP_VERSION"` 会同时命中 `module.exports = { APP_VERSION }` 行，`for /f` 第二次迭代把版本号覆盖成 `{ APP_VERSION }` 字面量——改 `findstr /b /c:"const APP_VERSION"` 行首锚定修复
- **v1.0.261126-17**（2026-11-26）
  - **命令行遥控通道（CLI remote control）**：利用单实例机制把「再次启动的 argv」变成遥控命令——`second-instance` 事件携带的 argv 经 `parseCliArgs` 解析后转发（首启参数排队到渲染层 `app:ready` 再投递，消除竞态）。命令集：`--show` / `--hide` / `--quit` / `--devtools` / `--model <名称或绝对路径>` / `--animation <名称|none>` / `--play <名称>`（单次播放任意 VRMA，播完回待机）/ `--facing <角度>`；名称匹配规则 = 去扩展名忽略大小写，先精确后子串；`--play` 别名 poke/surprise→surprise.vrma、hello/happy→hello.vrma；所有命令（含原始 argv）与匹配失败均落日志 `[cmd]`
  - **argv 抗重排解析**：实测 second-instance 的 argv 会被 chromium 重排（`registerSchemesAsPrivileged` 触发进程重拉，`--play surprise` 被拆成无值开关 + 插入 `--allow-file-access-from-files`/`--secure-scheme=...` 等噪声 + `surprise` 降级为位置参数）。解析器按「跳过噪声开关与 exe/app 路径 + 孤儿位置参数 FIFO 配给等待取值的开关」还原（chromium 两侧各自保序，FIFO 配对精确重建），多开关组合（`--play x --facing 90`）实测正确
  - `VRMAPlayer` 支持无待机动画的反应专用模式：`loadReaction` 无 mixer 时自动 `rebind`，`rebind` 不再因无 idle 提前返回（mixer 始终建立）——`(None)` 手写待机下 `--play` 也能用；`app.js` 换模型时对 reaction-only 播放器同样重绑
  - renderer 新增 `animations:playOnce` IPC（`playOnce`：以 `skill` kind 装载单次 clip、`setVRMA` 重联动画状态机、模型未就绪时排队）与 `app:ready` 信号；`start-pet.bat` 透传 `%*` 参数
  - 新增 Claude Code skill：`.claude/skills/live3d-pet/SKILL.md`——会话里说「让桌宠跳个舞/打个招呼/换个模型」即可通过本通道遥控桌宠（含命令表、匹配规则、日志验证与排错）
  - 实测：冷启动多开关（`--play surprise --facing 90`）、second-instance 全命令集（scrambled argv 还原）、换模型后 `--play`（animator 重联）、`--quit` 干净退出，全部通过
- **v1.0.261126-16**（2026-11-26）
  - ** hips 高度机制重构（治本）**：读 three-vrm-animation 源码确认 VRMA hips 轨道语义为「绝对高度 × (目标restY/动画restY) 直接写入 hips 骨骼」，但 mixer 的属性绑定与 normalized 机制组合下行为混乱（实测待机时 hips 被压到 0.296m、反应动画恢复 0.896m——点击瞬间上移 0.6m 即「突然站立+上移」的真相）。重构：`VRMAPlayer._extractHipsHeight` 把 hips 位移轨道从 clip 中摘除（mixer 不再写 hips 骨骼），高度数据经「首帧归零 + 漂移钳制」后由 Animator 每帧采样、以 **`vrm.scene.position.y` 整体平移**跟随（阻尼 6/s）——坐下整体下沉、跳起整体上移、脚与地面相对关系保持，所有状态同一阻尼通道零跳变
  - 待机循环不参与高度跟随（实测 ChatVRM idle_loop 的 hips 轨道含深度下蹲段且语义不一致，恒定贴钳制下界）；只有反应动画采样高度
  - 诊断基建：`scripts/test-bvh-tracks.mjs`（BVHLoader 行为打印）、渲染层 uncaught/unhandledrejection 捕获带堆栈、一次性 [diag] 日志
- **v1.0.261126-15**（2026-11-26）
  - 修复：**反应动画播放时整个桌宠上移一段距离**——BVH 骨架 rest 定义高度与动捕 MOTION 实际站姿高度不匹配，转换出的 hips 位移轨道带恒定偏移，播放全程整体悬空。`_pinHipsToCenter` 新增「首帧归零」基准（对所有来源 VRMA 通用）：反应动画起始姿势与待机对齐，后续跳起/蹲下的相对起伏完整保留，恒定偏移消除
- **v1.0.261126-14**（2026-11-26）
  - **反应动画平滑过渡**：mixer 注册 `finished` 事件（此前 LoopOnce 播完无人接管，状态机卡在 REACTION 定格在站姿——「点击突然站立」的主因）；待机↔反应全部切换改为 0.2s 交叉淡入淡出，待机动画时间线连续不重置；被互动中断时反应停止、待机渐入恢复
  - **新增朝向控制**：鼠标滚轮悬停在桌宠上滚动 ±45° 步进转向（正面/斜侧/侧面/斜背面/背面循环），右键菜单 `Facing` 区块五档直达；角度经阻尼平滑插值，头发弹簧骨骼随转身自然摆动
  - 修复：`updateFacing` 误把旋转写在 VRM 实例上（正确目标是 `vrm.scene`），导致每帧异常触发帧循环保护清空动画、桌宠定格站姿
  - 说明：当前动作库主要来源为 SillyTavern 生态的 BVH 动捕转换件（非 VRoid Hub 原生），漂移/接地质量参差；VRoid Hub 原生 VRMA 需登录手动下载后放入 `animations/`
- **v1.0.261126-13**（2026-11-26）
  - 修复：**hips 高度被钉死导致接地感丢失**（v12 的 ±0.15m 钳制把臀部钉在静息高度，坐下/躺下时腿在动而脚悬空）——动捕数据本身物理一致（地板不动、臀部随腿部姿势下沉），垂直位移应完整保留。垂直钳制放宽为 [-0.6, +0.25] m：坐下（约 -0.25m）、躺下（约 -0.5m）的合法位移完整保留，只拦截动捕漂移（部分 BVH 轨道随时间漂移数米）造成的出画。轨道级与帧级两层同步放宽
  - 权衡：漂移严重的动作仍会被钳在边界（脚插进地面、上半身可见），属数据质量问题；建议优先使用 VRoid Hub 等原生 VRM 动作
- **v1.0.261126-12**（2026-11-26）
  - 修复：**换部分动作后桌宠出画消失**（日志证实动画加载成功无报错，是模型被移出画面）——BVH 源动作的 hips 垂直位移经 VRMA 播放适配会被放大（源模型与目标 VRM 体型比例差），坐下/大幅起伏类动作把模型沉出窗口。双层钳制：轨道级 `_pinHipsToCenter` 对 Y 位移 clamp ±0.15m + 帧级 `_clampHipsHeight()` 以模型实际 hips 静息高度为锚每帧夹紧。副作用：坐下类动作的臀部高度会被压到 ±0.15m，呈现为半蹲悬空而非落座
  - 此前诊断结论：换动作加载从未失败、双击 bat 从未失效——「消失/打不开」均为模型出画导致窗口全透明产生的错觉
- **v1.0.261126-11**（2026-11-26）
  - `second-instance` 唤醒行为落日志（`appendLog` 上移主模块共用），确认「双击 bat = 唤醒已有实例」链路一直正常
- **v1.0.261126-10**（2026-11-26）
  - 修复：**换动画后桌宠"消失"**——某动作 VRMA 数据在播放时抛异常，帧循环无保护导致 rAF 死亡（透明窗口内容空白 = 看不见桌宠），冻结实例又占着单实例锁使再次双击 bat 只唤醒不可见窗口。帧循环每一步加 try/catch：animator 出错自动丢弃 VRMA、`forceIdle()` 回手写待机（桌宠永不消失），rAF 无条件继续
  - 修复：换动画前先 `setState('idle')` 中断正在播的反应动画，避免 mixer 替换后 animator 卡死在 REACTION 状态
  - 新增日志落盘：renderer console / `render-process-gone` / `unresponsive` 写入 `ai-live3d.log`（项目根，不入 git）——bat 分离启动看不到 stdout，此后所有启动方式都可排查
- **v1.0.261126-9**（2026-11-26）
  - **互动反应迁入 VRMA**：新增 `STATE.REACTION`，`VRMAPlayer` 支持单次反应 clip（`LoopOnce`，`loadReaction` 预加载 / `startReaction` 播放 / finished 事件自动回待机循环）。映射：**戳 → `surprise.vrma`（惊讶）、双击 → `hello.vrma`（挥手问好）**；素材缺失自动降级手写动画；反应播放期间手写层只叠加对应表情（surprised/happy）；摸头是持续状态，保持手写反馈
  - 新增 `start-pet.bat`：双击即启动桌宠（首次自动 npm install + 构建，之后直接启动）；`scripts/install-shortcut.ps1` 一键创建桌面快捷方式（已创建「AI Live3D Pet.lnk」）
- **v1.0.261126-8**（2026-11-26）
  - **动作库扩容至 126 个 VRMA**：镜像下载 [test157t/VRM-Assets-Pack-For-Silly-Tavern](https://github.com/test157t/VRM-Assets-Pack-For-Silly-Tavern) 的 116 个 BVH 动捕动作（打招呼/跳舞/走跑/坐下/惊讶/生气/害怕/感恩等）本地批量转换为 VRMA（116/116 成功），加 9 个现成 VRMA（greeting/hello/peace sign/spin 等）+ 原有 idle_loop
  - 新增离线转换器：`scripts/bvh-converter/` 复刻官方 [vrm-c/bvh2vrma](https://github.com/vrm-c/bvh2vrma) 转换核心（MIT），`scripts/convert-bvh-to-vrma.ts` 支持批量转换 + BVH 单位自动探测（cm/dm），Node 下运行需 FileReader polyfill（已内置）
  - 右键菜单 `Animation` 区块改为分组子菜单：Actions / Dances / Idle & Sit / Emotions & Others，126 项不再撑爆菜单
- **v1.0.261126-7**（2026-11-26）
  - 修复：**VRMA 待机角色左右乱窜**——`idle_loop.vrma` 为直播场景制作，自带 hips 水平位移轨道；`VRMAPlayer._pinHipsToCenter()` 加载后把 hips 位移的 X/Z 分量清零（保留 Y 起伏），任何 VRMA 强制「原地站桩」适配桌宠窗口
  - 修复：**欢呼时双手臂在背后交叉**——normalized 骨骼中左臂沿 $-X$，`rotation.z` 正向转过 90° 垂直线后手臂越过身体中线甩向对侧；上举改为反向旋转（从下垂 63° 转回水平再转负角度至斜上外侧），幅度从 +0.95 改为 -2.0 方向
- **v1.0.261126-6**（2026-11-26）
  - **接入 VRMA 动画路线**：新增 `@pixiv/three-vrm-animation` 依赖与 `src/core/vrma.js`（`VRMAPlayer`：GLTFLoader + `VRMAnimationLoaderPlugin` 解析 `.vrma`，`createVRMAnimationClip` 生成 AnimationClip，`rebind()` 换模型时免下载重绑）
  - **与手写动画互斥**：待机时 VRMA 驱动标准骨骼（`Animator.update` 让位），任何互动（摸头/拖拽/戳/欢呼）期间自动暂停 VRMA、由手写姿势接管，回待机自动恢复播放；VRMA 自带表情轨道时不写入手写表情避免覆盖
  - 右键菜单新增 `Animation` 区块：`(None)`（手写待机）/ 各 `.vrma` 勾选切换；`animations/` 目录增删文件即刻生效
  - 内置动画：`idle_loop.vrma`（pixiv/ChatVRM 官方待机循环，157,664 字节镜像下载校验一致）；API 用法经 `node_modules/@pixiv/three-vrm-animation` 类型定义核对（`gltf.userData.vrmAnimations`、独立函数 `createVRMAnimationClip(vrmAnimation, vrm)`）
- **v1.0.261126-5**（2026-11-26）
  - 重做欢呼跳跃动画：原来是 `|sin|` 乘衰减系数（周期边界速度突变、手臂节奏与跳跃脱节），改为符合物理的四段式——**预备下蹲 → 重力抛物线腾空（同步举臂）→ 落地压低缓冲 → 小回弹站直**，全部相位在同一时间轴上，手臂摆动只在腾空段叠加小幅波
  - 被戳（poke）动画同步改为「先受惊微蹲 18% 时长 → 抛物线弹起」，不再是对称正弦浮动
- **v1.0.261126-4**（2026-11-26）
  - 修复：**手臂始终 T-pose 平举**（A-pose 在基础姿态捕获之后才设置，每帧重置又把手臂还原成 T-pose，伸开的手被窗口裁掉）→ 姿势应用抽成共享模块 `src/core/pose.js`，Animator 与取景都在捕获/计算**之前**应用 A-pose
  - 修复：**取景只按高度算、手部出窗**（窗口竖长宽高比 0.63，T-pose 臂展超出横向视野；Seed-san 姿势特殊裁切更多）→ 取景改为**按骨骼关节位置**计算包围盒（`Box3.setFromObject` 对蒙皮网格只会返回 T-pose bind-pose 包围盒，不反映实际姿势），并让宽、高两轴都参与相机距离计算
- **v1.0.261126-3**（2026-11-26）
  - 新增：**右键随时更换模型**——在宠物或面板上右键弹出原生菜单，列出 `models/` 全部模型（当前模型打勾）+「打开文件...」；菜单每次弹出时实时扫描目录，往 `models/` 里增删文件即刻生效
  - 新增模型 4 个（镜像下载，glTF 校验通过）：VRoid 官方示例 AvatarSample_A/B/C（动漫风上色）、VRM 官方示例 Seed-san；连同原有素模共 5 个，启动默认加载文件名排序第一个（AvatarSample_A）
  - 主进程新增 `models:current`（renderer 回报实际加载的模型路径，供菜单勾选）与 `menu:modelPicker`（右键弹菜单）IPC
- **v1.0.261126-2**（2026-11-26）
  - 修复：设置面板无法隐藏（`#panel` 的 ID 选择器特异性压过 `.hidden`，白色面板一直盖住模型）→ `.hidden` 加 `!important`
  - 修复：点击/手势无反应 → 点击穿透判定从「renderer 依赖 `forward:true` 转发的 mousemove 切换」重构为「主进程 40ms 轮询 `screen.getCursorScreenPoint()` 对照模型包围矩形」（渲染层每帧经 `hit:updateRegion` 上报模型/面板的窗口相对矩形）
  - 调整：环境光 0.55π → 0.35π、平行光 π → 0.9π，模型颜色不再泛白
- **v1.0.261126-1**（2026-11-26）
  - 首个可运行版本：Electron 透明置顶无边框窗口 + 系统托盘
  - VRM 模型加载（`@pixiv/three-vrm` v3 + three r170+，自定义 `live3d-model://` 协议解决 renderer 无法 fetch `file://` 的问题）
  - 一期手势互动全部实现：摸头（头部滑动触发开心表情+蹭手）、拖拽身体（窗口跟随+惯性倾斜+手臂挥动）、快速点击（受惊弹跳）、双击（欢呼跳跃）
  - 待机动画：呼吸、随机眨眼、头部/视线跟随鼠标、随机歪头
  - 点击穿透：模型区域外鼠标事件完全穿透到桌面，模型区域自动恢复交互
  - 预留接口：AI 对话（`src/ai/chat-provider.js`）、摄像头手势（`src/hand-tracking.js`）、电脑↔手机漫游（`src/sync/roaming.js`）
  - esbuild 打包 renderer 为单文件 bundle；pillow 生成托盘/窗口图标

## 功能现状

| 阶段 | 功能 | 状态 |
|---|---|---|
| 一期 | 鼠标/触摸手势互动（摸头、拖拽、戳、双击） | ✅ 已实现 |
| 一期 | 待机动画（呼吸/眨眼/视线跟随/歪头） | ✅ 已实现 |
| 一期 | 透明置顶 + 点击穿透 + 托盘控制 | ✅ 已实现 |
| 一期 | VRMA 待机动画（VRM Animation 标准格式，互斥混合） | ✅ 已实现 |
| 二期 | 摄像头手势识别（MediaPipe Hands：挥手/比心/隔空摸头） | 预留接口 |
| 三期 | AI 对话（LLM 回复 + 情绪驱动表情 + 口型同步） | 预留接口 |
| 四期 | 手机网页端（局域网扫码，同一 renderer bundle，触摸交互） | ✅ 已实现 |
| 四期 | 双向同步 + 手机端控制台（换模型/换动画/朝向，WS 实时跟随） | ✅ 已实现 |
| 四期 | 漫游交接（跑出/跑入动画，断线自动回家，`--show` 召回） | ✅ 已实现 |
| 云版 | 固定链接完整播放器（CDN 托管，电脑关机可玩） | ✅ 已实现 |
| 云版 | 跨设备云同步（CloudBase 实时数据库，匿名登录，无电脑跟随） | ✅ 已实现 |
| 云版 | 自定义域名 `zc.leige.online`（CF Worker 前置 + TCB 内容） | ✅ 已上线 |
| 云版 | 云漫游（任意浏览器间接/送/串门记录/在线名单/断线自动回云） | ✅ 已上线（待真机验收） |
| 换装 | 👗 画衣间：模型身上直接画衣服（颜色/图案/质地/笔刷），存衣柜随时穿脱 | ✅ 已实现（本地衣柜，不跨设备） |

## 技术栈

- **壳**：Electron 33（透明无边框置顶窗口、托盘、单实例锁、点击穿透 `setIgnoreMouseEvents`）
- **渲染**：Three.js + `@pixiv/three-vrm` v3（VRM 表情/口型/视线/弹簧骨骼），桌面与手机浏览器共用同一 bundle
- **手机端**：主进程局域网 HTTP + WebSocket 服务（`node:http` + `ws`）+ `qrcode`（扫码窗口 SVG）
- **云版**：腾讯云 CloudBase 静态托管（页面/模型/动画）+ 实时数据推送（`@cloudbase/js-sdk` 子路径按需加载：app/auth/database/realtime，匿名登录 + `pet_state/global` 共享文档 watch）
- **打包**：esbuild（renderer 打成单文件 `dist/bundle.js`，避开 `file://` ESM 限制）
- **模型**：VRM 1.0/0.x（示例模型来自 pixiv/three-vrm 官方仓库；推荐用 [VRoid Studio](https://vroid.com/studio) 自己捏）
- **图标**：`scripts/gen_icon.py`（uv + pillow 生成）

## 目录结构

```
ai-live3d/
├── main/                    # Electron 主进程
│   ├── main.js              # 窗口/托盘/IPC/自定义协议 live3d-model:///漫游编排
│   ├── lan.js               # 局域网 HTTP+WS 服务 + 手机扫码 QR 窗口（四期）
│   ├── preload.js           # contextBridge 暴露 window.live3d
│   ├── tray.js              # 托盘菜单（换模型/显示隐藏/退出）
│   └── version.js           # APP_VERSION 唯一来源
├── src/                     # 渲染进程（平台无关，桌面/手机网页共用）
│   ├── app.js               # 入口：加载模型 → 交互 → 帧循环
│   ├── index.html           # UI（无模型时的设置面板、对话气泡位、debug 角标）
│   ├── styles.css
│   ├── platform.js          # 平台适配层：Electron 桥 vs 浏览器降级（WS 同步）
│   ├── web-picker.js        # 手机端控制台（漫游/朝向/模型/动画选择，web only）
│   ├── cloud-roam-ui.js     # 云漫游 UI（首次起名弹窗 + 桌宠去向面板）
│   ├── wardrobe.js          # 👗 画衣间：模型身上直接画衣服 + IndexedDB 衣柜（穿/脱/编辑）
│   ├── core/
│   │   ├── viewer.js        # Three.js 场景/相机自动取景/VRM 加载
│   │   ├── animator.js      # 动画状态机（idle/petting/grabbed/poked/happy）
│   │   ├── vrma.js          # VRMA 待机动画播放器（three-vrm-animation）
│   │   ├── pose.js          # 共享 A-pose 常量与应用
│   │   └── expression.js    # 表情缓动混合器（含口型接口）
│   ├── interaction/
│   │   ├── hit-test.js      # 屏幕空间命中判定（头/身体包围球，非网格 raycast）
│   │   └── mouse.js         # Pointer Events 手势（鼠标+触摸通用）
│   ├── ai/chat-provider.js  # 三期接口：LLM 对话 + 情绪映射 + 口型
│   ├── hand-tracking.js     # 二期接口：MediaPipe 手势
│   └── sync/
│       ├── roaming.js       # 四期接口：设备间漫游协议（PC WS 通道）
│       └── cloud.js         # 云同步通道（CDN 页：匿名登录 + 实时数据库 watch）
├── models/                  # 放 .vrm 模型（见 models/README.md，不入 git）
├── animations/              # 放 .vrma 待机动画（见 animations/README.md，不入 git）
├── assets/                  # icon.png / tray.png + PWA（manifest.webmanifest / sw.js / icon-{192,512}.png）
├── .claude/skills/live3d-pet/SKILL.md  # Claude Code 遥控 skill（命令行通道）
├── cloud/zc-worker/         # zc.leige.online 的 CF Worker 反代（wrangler.toml + src/worker.js，头白名单/缓存/路径重写）
├── scripts/gen_icon.py      # 图标生成脚本
├── scripts/make-portable.bat # 便携 zip 打包（无需 Node 的分发包）
├── dist/bundle.js           # esbuild 产物（不入 git，npm start 自动构建）
└── package.json
```

## 使用方式

**双击 `start-pet.bat`**（或桌面快捷方式「AI Live3D Pet」）即可启动；首次运行会自动安装依赖并构建。

命令行方式：

```bash
npm install   # 首次；Electron 二进制走 npmmirror（见 .npmrc）
npm start     # 构建 renderer + 启动桌宠
```

1. 首次启动若无模型，会弹出设置面板：把 `.vrm` 放进 `models/` 文件夹，或点「打开文件...」选择
2. **换模型 / 换待机动作**：在宠物上**右键**弹出菜单——模型列表勾选切换 + `Animation` 区块切换 `.vrma` 待机动画（`(None)` 为手写待机）；往 `models/`、`animations/` 文件夹增删文件即刻生效
3. 交互：
   - **摸头**：在头部来回滑动（累计约 90px 路径触发）→ 开心眯眼、头部蹭手
   - **拖拽**：按住身体拖动 → 窗口跟随、身体反向倾斜、手臂挥动
   - **戳**：快速点击（<300ms 且移动 <6px）→ 受惊弹跳
   - **双击**：欢呼跳跃 + 挥手
   - 模型以外区域鼠标完全穿透，不影响正常使用电脑
3. 托盘图标：换模型 / 显示隐藏 / DevTools / 退出
4. 调试：`electron . --args --` 后在 URL 加 `?debug=1`（或托盘菜单 Open DevTools）显示版本/FPS/状态角标

> 注意：拖拽用屏幕坐标计算窗口位移，快速点击判定 300ms/6px 阈值；点击穿透切换由 renderer 命中判定驱动（`hit:updateRegion` IPC 上报区域 + 主进程轮询光标）。

### 命令行遥控（CLI / Claude Code skill）

桌宠运行中，再次带参数启动即向已有实例下发命令（首启参数同样生效）。CMD 里直接 `start-pet.bat --play hello`；Git Bash（Claude Code）里：

```bash
cd /d/cc/codex/ai-live3d && ./start-pet.bat --play hello        # 单次播放动作，播完回待机
./start-pet.bat --animation none    # 切换常驻待机动画（none=手写待机）
./start-pet.bat --model AvatarSample_B
./start-pet.bat --facing 90         # 转身（0/45/90/135/180）
./start-pet.bat --lan off           # 关局域网服务（on 开 / toggle 切换）
./start-pet.bat --qr                # 弹出手机扫码窗口（服务未开会自动启动）
./start-pet.bat --hide              # 隐藏（--show 显示/从手机召回桌宠，--quit 退出）
```

名称匹配：去扩展名忽略大小写，先精确后子串；`--play` 支持 `poke/surprise`、`hello/happy` 等别名；多命令可组合（`--play hello --facing 90`）。命令回执（含原始 argv）与匹配失败都写入 `ai-live3d.log` 的 `[cmd]` 行。配套 **Claude Code skill** `.claude/skills/live3d-pet/SKILL.md`：装了 Claude Code 的会话里直接说「让桌宠跳个舞」即可遥控。

### 让桌宠跑进手机屏幕（局域网）

桌宠启动时**自动**在 `0.0.0.0:31790` 起局域网服务（端口被占自动顺延到 31794）。手机和电脑连**同一个 Wi-Fi** 后：

1. 托盘图标右键 → **Show QR code**（或 `start-pet.bat --qr`），弹出扫码窗口
2. 手机扫码（或浏览器直接输入 `http://<电脑IP>:31790`，窗口里列了全部候选地址）
3. 手机上出现同款桌宠：自动加载默认模型与待机/反应动画，**摸头滑动 / 拖动 / 戳 / 双击欢呼**全部触摸手势可用
4. **装成 App（去浏览器壳）**：
   - **iPhone**：Safari 分享 →「添加到主屏幕」→ 得到独立图标，点开**全屏无浏览器 UI**（PWA standalone）
   - **Android**：**走公网链接（HTTPS）时同样能安装全屏 PWA**（Chrome 菜单「安装应用」，图标进应用抽屉）——借朋友玩的那条路对安卓是最佳体验；同一局域网 `http://` 只能加「快捷方式」（打开带地址栏，Chrome 规定免地址栏安装仅限 HTTPS）
5. 手机右下角**悬浮 dock**（📱 / 🖥 / ☰ 竖排三圆钮）：**📱 留在这里**、**🖥 送到电脑**随时可点；**☰ 桌宠控制台**——模型横向药丸 + 待机动画折叠分组（默认收起，点组名展开，筛选框自动展开匹配），选择实时同步到电脑和其它已连接手机；**空白处横向拖动**连续旋转桌宠（任意角度，拖身体仍是移动位置），旋转同步全端
6. **漫游**：dock 的「📱 留在这里」或托盘 `Send pet to phone`——桌宠跑出电脑屏幕边缘、从手机右缘跑进来（电脑窗口隐藏）；「🖥 送到电脑」或 CLI `--show` 送回；**多台手机在线时定向移交**（谁点 📱 桌宠去谁那，其余台自动收起，托盘发送时弹选择器；手机之间可直接对转）；持有桌宠的手机断线/关页 → 桌宠自动回电脑，不会走丢
7. **跨网络（手机走流量/不在同一 Wi-Fi）**：两条路
   - **公网链接（推荐，朋友零安装）**：托盘 `Public link (internet)` 或 `start-pet.bat --tunnel on`（需先 `winget install Cloudflare.cloudflared`）→ 得到 `https://xxx.trycloudflare.com`，发给朋友或让他扫二维码窗口里的新码；他玩完你 `--show` 召回、关掉隧道即可
   - **Tailscale**：PC + 各 iPhone 登录同一账号（免费），手机访问 `http://<电脑的 100.x 地址>:31790`（自动出现在扫码窗口候选列表）；适合自己多设备长期用，借给朋友需他也装 Tailscale

注意：

- 首次开启 Windows 防火墙会弹一次「允许访问」，需勾选**专用网络**放行（局域网服务只暴露 `models/`、`animations/` 白名单文件，WS 仅 JSON 消息）
- 深色渐变背景只在网页模式生效，桌面透明窗口不受影响
- 经「打开文件...」加载的 `models/` 目录外模型不会同步到手机（手机无法访问该文件），动画同理
- 服务开关：托盘 `LAN server (phone access)` 或 CLI `--lan <on|off|toggle>`

### 打包发给别人（便携 zip）

```bash
scripts/make-portable.bat    # 产出 dist/ai-live3d-portable-<版本>.zip（v33 实测 183MB 压缩 / 393MB 解压）
```

对方**无需安装 Node.js**：解压后双击 `start-pet.bat` 即用（运行时只带 electron 二进制 + `qrcode`/`dijkstrajs`/`pngjs`/`ws` 四个纯 JS 包供扫码窗口与 WS 同步用，renderer 已是预构建单文件 bundle），CLI 遥控命令与手机扫码/同步/漫游功能同样可用。

**按老金要求瘦身（v33 起）**：`src/` 只打包运行必需的 `index.html` + `styles.css`（全部脚本逻辑都在 `dist/bundle.js`，.js 源码零打包）；内部 README.md 不进包，改为根目录 `USAGE.txt`（源文件 `assets/portable-usage.txt`，中文内容、bat 内纯 ASCII 不碰编码红线）。注意：公开分发前请确认 `models/`、`animations/` 内第三方素材的再分发许可。

## 开发

- 改 `src/` 后 `npm start` 会自动重新 esbuild；只调主进程可用 `npm run start:fast` 跳过构建
- 光照强度按 three r155+ 物理光照单位设置（DirectionalLight ≈ π），MToon 材质下显示正常
- A-pose 手臂角度常量 `A_POSE_ANGLE`（`src/core/animator.js`）：normalized 骨骼下左手取正、右手取负

## 路线图

1. **二期**：MediaPipe Hands 摄像头手势（`src/hand-tracking.js` 已定 GESTURE 契约：挥手→开心、隔空摸头→petting、比心→开心+气泡、指点→视线跟随）
2. **三期**：AI 对话（`src/ai/chat-provider.js` 已定契约：`send(text) → { reply, emotion }`，情绪映射到 VRM 表情，`speak()` 驱动口型；API Key 走环境变量）
3. **四期**：✅ 手机网页端 + WS 双向同步 + 漫游交接均已完成（HTTP/WS 服务 `main/lan.js`，手机控制台 `src/web-picker.js`，漫游客户端 `src/sync/roaming.js`，跑出/跑入动画 `viewer.petRoot`）
4. **四期·可选增强**：多手机同时在线时的目标选择（当前广播到全部）、漫游时携带 mood/位置等更丰富的宠物状态
