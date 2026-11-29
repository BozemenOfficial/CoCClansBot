import { ServiceError } from "../errors.mjs";

const RequestBudget = class {
  constructor(limit = 40, durationMs = 45e3) {
    this.limit = limit;
    this.deadline = Date.now() + durationMs;
  }
  limit;
  used = 0;
  deadline;
  get available() {
    return Date.now() < this.deadline ? this.limit - this.used : 0;
  }
  take() {
    if (this.available <= 0) throw new ServiceError("budget_exhausted");
    this.used++;
  }
};
function boundedFetch(budget, upstream = fetch) {
  return async (input2, init) => {
    budget.take();
    const signal = init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(5e3)]) : AbortSignal.timeout(5e3);
    const response = await upstream(input2, { ...init, signal, redirect: "manual" });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ServiceError("redirect_blocked");
    }
    return response;
  };
}

export { RequestBudget, boundedFetch };
