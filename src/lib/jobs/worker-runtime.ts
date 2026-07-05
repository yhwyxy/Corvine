export interface JobWorkerRunResult {
  status: string;
  [key: string]: unknown;
}

export interface JobWorkerRegistration {
  name: string;
  runOnce(): Promise<JobWorkerRunResult>;
}

export interface JobWorkerRuntimeOptions {
  workers: JobWorkerRegistration[];
  idleDelayMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export type JobWorkerRuntimeRunOnceResult =
  | {
      status: 'idle';
      results: Array<JobWorkerRunResult & { worker: string }>;
    }
  | {
      status: 'worked';
      results: Array<JobWorkerRunResult & { worker: string }>;
    };

export interface JobWorkerRuntimeDaemonOptions {
  signal?: AbortSignal;
  maxIterations?: number;
}

export interface JobWorkerRuntimeDaemonResult {
  status: 'stopped';
  iterations: number;
  worked: number;
}

export interface JobWorkerRuntime {
  runOnce(): Promise<JobWorkerRuntimeRunOnceResult>;
  runDaemon(options?: JobWorkerRuntimeDaemonOptions): Promise<JobWorkerRuntimeDaemonResult>;
}

export function createJobWorkerRuntime(options: JobWorkerRuntimeOptions): JobWorkerRuntime {
  const idleDelayMs = options.idleDelayMs ?? 1000;
  const sleep = options.sleep ?? delay;

  return {
    async runOnce() {
      const results: Array<JobWorkerRunResult & { worker: string }> = [];

      for (const worker of options.workers) {
        const result = await worker.runOnce();
        results.push({ worker: worker.name, ...result });
      }

      return {
        status: results.some((result) => result.status !== 'idle') ? 'worked' : 'idle',
        results,
      };
    },

    async runDaemon(daemonOptions = {}) {
      let iterations = 0;
      let worked = 0;

      while (!daemonOptions.signal?.aborted) {
        if (
          daemonOptions.maxIterations !== undefined &&
          iterations >= daemonOptions.maxIterations
        ) {
          break;
        }

        const result = await this.runOnce();
        iterations += 1;

        if (result.status === 'worked') {
          worked += 1;
          continue;
        }

        if (daemonOptions.signal?.aborted) {
          break;
        }

        await sleep(idleDelayMs, daemonOptions.signal);
      }

      return {
        status: 'stopped',
        iterations,
        worked,
      };
    },
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timeout = setTimeout(resolve, ms);

    signal?.addEventListener('abort', () => {
      clearTimeout(timeout);
      resolve();
    }, { once: true });
  });
}
