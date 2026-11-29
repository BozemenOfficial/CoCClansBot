const SyncJobs = class {
  constructor(store, sync, telegram, panels) {
    this.store = store;
    this.sync = sync;
    this.telegram = telegram;
    this.panels = panels;
  }
  store;
  sync;
  telegram;
  panels;
  async enqueue(chat, by) {
    const owner = crypto.randomUUID();
    if (!await this.store.lease("sync-jobs", owner)) return "busy";
    let locked = false;
    try {
      const old = await this.store.syncJob(chat);
      if (old?.state === "pending" || old && !old.notified) return "busy";
      locked = await this.store.lease("sync", owner);
      if (!locked) return "busy";
      const group = await this.store.group(chat);
      if (!group) return "busy";
      await this.store.discover(chat, group.clan_tag);
      await this.store.queueSync(chat, by);
      return "queued";
    } finally {
      if (locked) await this.store.release("sync", owner);
      await this.store.release("sync-jobs", owner);
    }
  }
  async runNext() {
    const owner = crypto.randomUUID();
    if (!await this.store.lease("sync-jobs", owner)) return true;
    try {
      let job = await this.store.nextSyncJob();
      if (!job) return false;
      const processed = job.state === "pending";
      if (processed) {
        const result = await this.sync.run({ chat: job.chat_id });
        if (result.busy) return true;
        await this.store.progressSyncJob(job.chat_id, result);
        if (result.failed) await this.store.deferJob(job.chat_id, result.retryAfter ?? 300);
        job = await this.store.syncJob(job.chat_id);
      }
      if (job.state === "done" && !job.notified) {
        try {
          const text = `\u2705 \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043D\u0438\u043A\u043E\u0432 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043D\u0430

\u{1F465} \u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E \u2014 ${job.checked}
\u270F\uFE0F \u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u043E \u2014 ${job.updated}
\u23ED \u041F\u0440\u043E\u043F\u0443\u0449\u0435\u043D\u043E \u2014 ${job.skipped}
\u26A0\uFE0F \u041E\u0448\u0438\u0431\u043E\u043A \u2014 ${job.failed}

\u{1F6E1} \u0410\u0434\u043C\u0438\u043D\u043E\u0432 \u0438 \u043E\u0442\u043A\u043B\u044E\u0447\u0438\u0432\u0448\u0438\u0445 \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044E \u043F\u0440\u043E\u043F\u0443\u0441\u043A\u0430\u0435\u043C.`;
          if (this.panels) await this.panels.show(job.chat_id, job.requested_by, text);
          else await this.telegram.sendMessage(job.chat_id, text);
          await this.store.notifiedSyncJob(job.chat_id);
        } catch {
          await this.store.deferJob(job.chat_id, 300);
        }
      }
      return processed;
    } finally {
      await this.store.release("sync-jobs", owner);
    }
  }
};

export { SyncJobs };
