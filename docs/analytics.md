# 匿名使用统计

网页（`assets/track.js`）把行为事件攒成一批，页面结束时发给 `/api/track`（`functions/api/track.js`），写入 Workers Analytics Engine 的数据集 `dsh_registry_events`。它用来回答“改了搜索或首页以后，情况变好了吗”，插件排序不读这些数据。对访客的说明在 `policy.html` 第 06 节，改字段时要一起改。

## 一次页面访问最多一个请求

Functions 每天只有 100,000 次免费额度，整个账号共用，用完后插件页只剩静态模板。所以事件先在页面里排队：

- 关闭或离开页面时（`pagehide`）发送一次，此后这次访问不再发送。没有事件就不发请求。
- 页面被切到后台时，手机上立即发送，因为系统可能直接回收页面；桌面上等 5 分钟再发，因为常见的路径是“打开 GitHub 标签页看一眼，再回来复制命令”，切走就发会丢掉这次复制。
- 用后退键恢复的页面算一次新的访问。
- 一批最多 20 条。满了以后，复制和跳转会挤掉最早的搜索。

所以数字是下限：浏览器崩溃、额度用完、发送之后的操作都不会被记录。`timestamp` 是发送时间，不是事件发生的时间。

## 事件

| 事件 | 什么时候记 |
|---|---|
| `view` | 打开插件详情页 |
| `copy` | 成功复制安装命令（安装弹窗和详情页都算），或在安装弹窗里复制来源；两者不区分 |
| `outbound` | 点击去 GitHub 仓库的链接 |
| `search` | 首页关键词变化，并停下 1.5 秒，或接着点了插件、离开页面 |
| `filter` | 关键词没变，选了另一个分类；切回“全部”不记 |

链接里自带的关键词和分类（分享链接、从详情页返回）不算新的搜索，但从那里复制命令仍然算“来自搜索”。

## 字段

列的位置固定，只能在后面追加，不能改顺序。批量发送上线之前写入的行只有前三列，其余为空字符串或 0。

| 列 | 含义 |
|---|---|
| `blob1` | 事件名 |
| `blob2` | 插件 ID；`search` 和 `filter` 为空 |
| `blob3` | 访问者摘要：IP 加盐哈希的前 16 位，盐里带 UTC 日期，每天更换 |
| `blob4` | 发生位置：`home`、`detail` |
| `blob5` | 插件事件的来路：`search`、`category`、`list`、`site`（本站其他页面）、`external`（站外或直接打开） |
| `blob6` | 分类；没有选分类时为 `all` |
| `blob7` | 关键词正好是首页推荐词时，记下这个词，否则为空 |
| `blob8` | 关键词的文字：`han`、`latin`、`mixed`、`other` |
| `double1` | 结果数 |
| `double2` | 关键词字数，最多记到 100 |
| `double3` | 1 表示当时开着筛选：分类、来源、语言等，或列表范围不是默认 |
| `index1` | 插件 ID，超过 96 字节会截断；搜索事件是事件名 |

不记录关键词原文、完整的来源网址、Cookie 和 IP。粘贴进搜索框的内容可能是密钥或私人信息，所以服务端也不接受原文字段。代价是只能知道“英文长词经常搜不到”，不能知道具体是哪个词。

Analytics Engine 保留三个月。免费计划每天可写 100,000 条、查询 10,000 次。

## 查询

在 Cloudflare 建一个只有 **Account → Account Analytics → Read** 权限的 API token，然后：

```sh
curl "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/analytics_engine/sql" \
  --header "Authorization: Bearer $API_TOKEN" \
  --data-binary @query.sql
```

数据量大时会抽样，每行代表 `_sample_interval` 次事件，所以计数用 `SUM(_sample_interval)`，不用 `COUNT()`。

### 每日搜索次数

```sql
SELECT
  toStartOfDay(timestamp) AS day,
  SUM(_sample_interval) AS searches,
  COUNT(DISTINCT blob3) AS visitors
FROM dsh_registry_events
WHERE blob1 = 'search' AND timestamp > NOW() - INTERVAL '30' DAY
GROUP BY day
ORDER BY day
```

### 无结果率

只算没有其他筛选的搜索，否则分不清是词搜不到，还是筛选太窄。只找到相近结果、没有一条完全匹配的搜索也算无结果，这样才看得出搜索缺哪些说法。

```sql
SELECT
  toStartOfDay(timestamp) AS day,
  SUM(_sample_interval) AS searches,
  sumIf(_sample_interval, double1 = 0) AS zero_results,
  sumIf(_sample_interval, double1 = 0) / SUM(_sample_interval) AS zero_result_rate
FROM dsh_registry_events
WHERE blob1 = 'search' AND double3 = 0 AND timestamp > NOW() - INTERVAL '30' DAY
GROUP BY day
ORDER BY day
```

想知道哪类词最容易搜不到，把 `day` 换成 `blob8`（文字类型）：

```sql
SELECT
  blob8 AS script,
  SUM(_sample_interval) AS searches,
  sumIf(_sample_interval, double1 = 0) / SUM(_sample_interval) AS zero_result_rate,
  SUM(_sample_interval * double2) / SUM(_sample_interval) AS average_length
FROM dsh_registry_events
WHERE blob1 = 'search' AND double3 = 0 AND timestamp > NOW() - INTERVAL '30' DAY
GROUP BY script
ORDER BY searches DESC
```

### 搜索到复制的比例

搜索过的访问者里，当天有多少人从搜索结果复制了安装命令：

```sql
SELECT
  day,
  COUNT() AS searching_visitors,
  countIf(copies > 0) AS copying_visitors,
  countIf(copies > 0) / COUNT() AS search_to_copy_rate
FROM (
  SELECT
    toStartOfDay(timestamp) AS day,
    blob3 AS visitor,
    countIf(blob1 = 'search') AS searches,
    countIf(blob1 = 'copy' AND blob5 = 'search') AS copies
  FROM dsh_registry_events
  WHERE timestamp > NOW() - INTERVAL '30' DAY
  GROUP BY day, visitor
)
WHERE searches > 0
GROUP BY day
ORDER BY day
```

同一个 IP 后面的多个人会算成一个访问者。人数少的日子波动很大，比较改动前后至少各取两周。

### 确认数据在写入

```sql
SELECT blob1 AS event, SUM(_sample_interval) AS events, MAX(timestamp) AS latest
FROM dsh_registry_events
WHERE timestamp > NOW() - INTERVAL '1' DAY
GROUP BY event
```

没有任何行时，先看 Pages 项目里有没有配置 `TRACK_SALT`：缺少它时服务端会跳过写入，响应头是 `x-track: skipped`。

## 本地查看

`npm run dev` 打开首页，事件会以 `[track]` 开头打印在浏览器控制台。`npm run dev:cloudflare` 能跑通 `/api/track`，但本地不会写入线上数据集。

## 不使用 Cloudflare Web Analytics

Cloudflare 自动注入的 `static.cloudflareinsights.com/beacon.min.js` 会被本站的安全策略（`script-src 'self'`）拦下，既没有数据，又让每个页面多一条控制台报错。不要为它放宽安全策略，应在后台关掉：**Web Analytics → 找到本站 → Manage site → Disable**。
