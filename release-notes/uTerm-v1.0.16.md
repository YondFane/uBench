# uTerm 1.0.16

## 中文

- 「设置 → 软件更新」在主源返回无效更新清单时也会尝试备用地址。主源临时故障、备用地址需要权限时，仍会按原有规则有限重试；公开主源正常时可继续匿名更新。

## English

- **Settings → Software update** also tries the fallback address when the primary source returns
  invalid update metadata. Temporary primary failures retain bounded retries when the fallback
  requires access. Updates remain anonymous while the public primary source is available.
