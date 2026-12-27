export class DocumentSaveQueue {
  private active: Promise<boolean> | null = null;

  // Join in-flight writes before testing dirtiness. Undo may match the old saved version.
  // 先等待进行中的写入，再检查是否仍需保存。撤销后的内容可能与旧版本相同。
  async flush(write: () => Promise<boolean>, dirty: () => boolean) {
    if (!(await this.run(write))) return false;
    if (dirty() && !(await this.run(write))) return false;
    return !dirty();
  }

  async run(write: () => Promise<boolean>): Promise<boolean> {
    // Every waiter must recheck: another save may have acquired the slot first.
    // 每个等待者都必须重新检查，其他保存请求可能已先占用写入位置。
    while (this.active) {
      if (!(await this.active)) return false;
    }
    const operation = Promise.resolve().then(write);
    this.active = operation;
    try {
      return await operation;
    } finally {
      if (this.active === operation) this.active = null;
    }
  }
}
