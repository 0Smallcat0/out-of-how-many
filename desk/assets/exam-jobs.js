export function backgroundExam() {
  let worker;
  let id = 0;
  const pending = new Map();
  const failure = () => new Error("The background check stopped. Try again.");

  function start() {
    const instance = new Worker(new URL("./exam-worker.js", import.meta.url), { type: "module" });
    instance.addEventListener("message", ({ data }) => {
      const task = pending.get(data.id);
      pending.delete(data.id);
      if (data.failed) task.reject(failure());
      else task.resolve(data.result);
    });
    instance.addEventListener("error", () => {
      instance.terminate();
      worker = undefined;
      for (const task of pending.values()) task.reject(failure());
      pending.clear();
    });
    return instance;
  }

  function run(job, ...args) {
    worker ??= start();
    const request = ++id;
    return new Promise((resolve, reject) => {
      pending.set(request, { resolve, reject });
      try {
        worker.postMessage({ id: request, job, args });
      } catch (error) {
        pending.delete(request);
        reject(error);
      }
    });
  }

  return {
    importTrials: (...args) => run("importTrials", ...args),
    checkTrials: input => run("checkTrials", input),
  };
}
