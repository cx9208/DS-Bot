# 任务跟进：没做完的事定时叫醒 Bot

- 日期：2026-11-25
- 相关：[群聊 Goal](2026-11-01-group-goal.md)（空闲时唤醒管理员的做法）、[Bot 交接](2026-10-16-bot-handoffs.md)（派活树、回答之后才跑完的后台任务）、[飞书数字员工](2026-11-17-feishu-digital-employee.md)（出错时通知用户的飞书私聊）

## 为什么

Bot 一轮结束后，只有新消息才会叫醒它：用户说话、别的 Bot 回复、后台任务结束、定时任务到点。一件要分几轮才能做完的事，中间只要有一环没把消息送回来，Bot 就会一直停着，没人发现。

生产上的事故（2026-11-24 夜间）：

1. 23:30，定时任务叫醒 Chief：「让 BAS 跑夜间全流程，等它回报，核对后发飞书群」。Chief 发消息给 BAS，按要求结束这一轮。
2. BAS 把脚本放到后台跑。中途 Chief 又派来一个临时点测，BAS 在夜间那一轮的结尾回答了点测，这段话作为夜间请求的回复交给了 Chief。
3. 00:17 脚本跑完，BAS 写好了夜间结果，但那一轮不属于任何请求，结果没有送到 Chief。
4. Chief 说「等夜间这轮跑完的报告」，之后再没有任何消息叫醒它，日报一直没发，也没人知道。

第 3 步已经单独修了（回答之后才跑完的后台任务，结果作为补充回报交回，见 Bot 交接）。但还会有别的断法：对方 Bot 出错停下、重启打断了后台任务、Bot 自己忘了最后一步。所以需要一层兜底：Bot 手上有没做完的事时，DS Bot 定时叫醒它检查，直到它标成做完或放弃。

## 已定的行为

### 一条跟进

跟进（follow-up）属于一个 Bot，存在 Bot 自己的记录里（`state.json` 的 `bot.followUps`），所以跨聊天分段、跨重启都在，Bot 删掉时一起删掉。不用 DSH 的会话级 Goal：Bot 的聊天会换段，会话级 Goal 跨不过去（和群聊 Goal 的理由一样）。

一条跟进记着：

- 标题，和要做成什么（原始要求，最多约 1,500 字）；
- 从哪来：定时任务（任务 id 和这次触发的时间），或 Bot 自己挂的；
- 开始时间、上次检查时间、连续没有进展的检查次数；
- 状态：`open`（在跟）、`waiting`（在等用户）、`done`（做完）、`dropped`（放弃）、`stale`（没人推得动，已告诉用户）。

结束的跟进（`done`、`dropped`、`stale`）只保留最近 20 条，供 `follow_up list` 查看。

### 怎么挂上

- **定时任务自动挂。** 定时任务的提醒进到 Bot 自己的聊天时（群里的定时任务不算，群有自己的 Goal），提醒里的每个任务挂一条跟进：标题是任务在定时任务列表里的名字（取不到时用 prompt 的第一行），要做成什么是任务的 prompt，并记下任务 id 和这次触发的时间。
- **一轮就做完的自动关。** 提醒开的那一轮结束时，如果 Bot 没有派活出去（派活树里没有它等着的活）、也没有留下还在跑的后台任务、也没有在等用户（问题卡片、视图卡片、批准），就当它在这一轮里做完了，跟进自动标成 `done`。这样「清单没变化就什么都不做」这类任务不用多调一次工具。
- **派了活的要明确关。** 只要提醒那一轮派了活、留了后台任务或在等用户，跟进就保持 `open`，直到 Bot 用 `follow_up` 标成 `done`（附一句做了什么）或 `dropped`（附原因）。
- **Bot 也可以自己挂。** 用户交代的长活、要等别人结果的事，Bot 可以 `follow_up open`，规则相同。团队规则里写一句：接下来会分几轮做完、中间要等别人的事，挂一条跟进。

### 什么时候叫醒

DS Bot 每分钟看一遍所有 `open` 的跟进。同时满足下面这些，才叫醒这个 Bot：

- 它空闲：自己的聊天里没有回合在跑，收件箱里没有排着的消息；
- 它没有在等别人：派活树里没有它等着交回的活；
- 它没有后台任务在跑；
- 它没有在等用户：没有没答的问题卡片、视图卡片，没有待批准的请求；
- 它没有停在一次出错上（等用户点重试）；
- 离它上一轮结束、也离这条跟进上次检查，都已经满 20 分钟。

所以正常在跑的时候（BAS 的脚本还在跑、Chief 在等 BAS）不会打扰；像事故里 00:02 之后那样什么都没在动，20 分钟后就会叫醒。

叫醒是往 Bot 自己的聊天发一条消息（`role: 'followup'`），开一轮。聊天里这一轮的开头显示「检查没做完的工作」，Bot 这一轮写的话照常显示。消息是：

> [Follow-up check from DS Bot]
> This work of yours is not marked done yet, and nothing you are waiting for is still running:
> - <id> · <标题> — started <多久以前> by your scheduled task (or: by you)[, checked N times before]. What it is for: <要做成什么>
>
> Find out where it stands (list_bots, the Bot you asked, the files it writes), then take the next step and finish it. When it is finished, call follow_up done with one line on what was done. If it cannot be finished, call follow_up drop with the reason. If it now waits for the user, ask them and call follow_up wait.

一个 Bot 同时有几条到期的，合成一条消息一起检查。

### 防止空转

- **有进展才继续叫。** Bot 自己聊天里的一轮结束时，如果它在等东西（派出去的活、后台任务、问题卡片或批准），或者用户在它的聊天里说了话，算有进展，没有进展的计数清零。
- **连续两次没有进展就停。** 跟进标成 `stale`，不再叫醒，并告诉用户：Bot 聊天的输入框上方出现一张卡片「还没做完：<标题>」，写明原因，点「知道了」收起；Bot 是飞书数字员工时，同时发到绑定用户的飞书私聊；其他接了 IM 的 Bot，发到用户最近一次从 IM 找它的那个聊天（和出错通知走同一条路）。
- **在等用户。** Bot 调 `follow_up wait`，跟进标成 `waiting`，不再叫醒；用户在 Bot 的聊天里（或飞书上对它）说话后回到 `open`，从头计时。
- **下一次来了，上一次就结束。** 同一个定时任务再次触发时，它上一次还没关的跟进标成 `stale`，写明「下一次已经开始」，并照上面的方式告诉用户。
- **最长 24 小时。** 挂了 24 小时还没关的，同样标成 `stale` 并告诉用户。
- 用户停下 Bot（停止按钮、`stop_bot`）不动跟进；Bot 被删掉时它的跟进一起删掉。

### `follow_up` 工具

每个 Bot 都有，只管自己的跟进：

| 动作 | 参数 | 做什么 |
|---|---|---|
| `list` | — | 列出自己 `open` / `waiting` 的跟进，和最近结束的 |
| `open` | `title`、`goal` | 自己挂一条 |
| `done` | `id`、`note` | 标成做完，`note` 必填，一句话说做了什么 |
| `drop` | `id`、`note` | 标成放弃，`note` 必填，说原因 |
| `wait` | `id`、`note` | 在等用户，暂停叫醒 |

`id` 可以省略：只有一条 `open` 的跟进时就是它。定时任务的提醒是 DSH 写的，带不上跟进的 id；Bot 要用 id 时调 `list`，检查消息里也写着 id。

`list_bots` 里每个 Bot 下面列出它 `open` / `waiting` 的跟进标题，方便看出谁手上挂着事。跟进不写进系统提示（提示前缀要稳定），要看就调 `follow_up list`。

### 重启

跟进在 `state.json` 里，重启后接着检查。重启会停掉后台任务，所以重启前在等后台任务的跟进，重启后会在 20 分钟后被叫醒检查。

## 不做什么

- 不自动判断「做完了没有」：做没做完只有 Bot 能说，DS Bot 只管叫醒和停止叫醒。
- 不在 Bot 正常工作、等别人、等后台任务时叫醒：这些情况已经有消息会把它叫回来。
- 不用 DSH 的会话级 Goal，原因见上。
- 群里不用这个：群有[群聊 Goal](2026-11-01-group-goal.md)。

## 已知限制

- 检查间隔固定 20 分钟，连续两次没有进展就停，暂不做成设置项。
- 一轮就做完的自动关，依据是「没派活、没后台任务、没等用户」；Bot 在这一轮里漏了一步（比如忘了发群），这层兜底看不出来。

## 代码

- `ds-bot/src/host/follow-ups.js`：跟进的记录、`follow_up` 工具、每分钟一次的检查。
- `ds-bot/src/host/turns.js`：定时任务提醒进到 Bot 自己的聊天时挂跟进；自己聊天的一轮结束时判断自动关和有没有进展；用户说话时把在等用户的跟进放回来。
- `ds-bot/src/host/schedules.js`：`reminderEntries` 读出提醒里的任务 id、触发时间和 prompt；`scheduleTitle` 取任务名字。
- `ds-bot/src/host/im/index.js`：`imFollowUpStale` 发 IM 提示。
- `ds-bot/src/client/follow-up-dock.js`：输入框上方的「还没做完」卡片。

## 变更

- 2026-11-25：设计并实现。
