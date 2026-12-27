export function autoCloseAgent(
  agent: string | undefined,
  code: number | null,
  keepTerminal = false,
) {
  return !keepTerminal && !!agent && code === 0;
}

export type SessionAttachment = {
  id: string;
  generation?: string;
  ready: Promise<void>;
  closed: boolean;
  disconnected?: boolean;
  reconnecting?: boolean;
  detaching?: Promise<void>;
};

export function releaseAttachment(
  current: SessionAttachment,
  detach: (id: string) => Promise<void>,
) {
  // Startup and disposal can overlap. Never detach before the host registers this attachment.
  // 连接建立和销毁可能重叠。必须等宿主注册连接后再释放。
  const release = () => detach(current.id);
  current.detaching ??= current.ready.then(release, release).catch((error) => {
    current.detaching = undefined;
    throw error;
  });
  return current.detaching;
}

export async function reconnectAttachment<T extends SessionAttachment>(
  slot: { current: T | null },
  detach: (id: string) => Promise<void>,
  attach: (previous: T) => Promise<void>,
) {
  const previous = slot.current;
  if (!previous?.disconnected || previous.closed || previous.reconnecting) return;
  previous.reconnecting = true;
  try {
    await releaseAttachment(previous, detach);
    if (slot.current === previous && !previous.closed) await attach(previous);
  } finally {
    previous.reconnecting = false;
  }
}

export async function closeAttachedSession(
  connection: Pick<SessionAttachment, "closed" | "ready" | "generation">,
  terminate: () => Promise<void>,
) {
  if (connection.closed) return false;
  connection.closed = true;
  try {
    // Reattachment can fail during close. The previous generation still identifies the shell.
    // 关闭期间重连可能失败。仍可通过之前的进程代次定位终端。
    await connection.ready.catch((reason) => {
      if (!connection.generation) throw reason;
    });
    await terminate();
    return true;
  } catch (error) {
    // Retain the attachment for retry; a failed close does not prove process termination.
    // 保留连接供重试；关闭失败不能证明进程已终止。
    connection.closed = false;
    throw error;
  }
}
