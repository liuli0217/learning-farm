/**
 * report.ts — how a driver run gets its result out of the browser.
 *
 * The page is opened by run.mjs (a loopback static server) and posts back to /result:
 * a PNG for --screenshot, the self-test report for --self-test. If the page was opened any
 * other way (a person pressing play), nothing is posted and the game just keeps running.
 */
interface PostScreenshot {
  png: string;
  width: number;
  height: number;
  frames: number;
  ink: number;
}

interface PostReport {
  report: unknown;
  error?: string;
}

export const driven = new URLSearchParams(location.search).has('driver');

/** Anything the page throws or logs as an error, kept for the report while a driver runs. */
export const pageErrors: string[] = [];
if (driven) {
  window.addEventListener('error', (e) => {
    pageErrors.push(`error: ${e.message} @ ${e.filename}:${e.lineno}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    pageErrors.push(`rejection: ${String((e as PromiseRejectionEvent).reason)}`);
  });
  const originalError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    pageErrors.push(`console.error: ${args.map((a) => (a instanceof Error ? a.stack ?? a.message : String(a))).join(' ')}`);
    originalError(...args);
  };
}

function post(body: unknown): Promise<void> {
  return fetch('/result', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then(
    () => undefined,
    () => undefined,
  );
}

/** Send the picture of the canvas as a data URL. */
export function postScreenshot(canvas: HTMLCanvasElement, frames: number, ink: number): Promise<void> {
  const png = canvas.toDataURL('image/png');
  const body: PostScreenshot = { png, width: canvas.width, height: canvas.height, frames, ink };
  return post(body);
}

export function postReport(report: unknown, error?: string): Promise<void> {
  const body: PostReport = { report, error };
  return post(body);
}
