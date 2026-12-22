// Shared globals for the classic-script build.
//
// `App` is declared by src/app.ts (top-level `const App` — visible to every
// page script loaded after it). `window._lastJobs` is set by src/index.ts and
// read by its delegated click handlers.

type ToastType = "success" | "error" | "info";

interface AppApi {
  setBasePath(path: string): void;
  api(path: string, options?: RequestInit): Promise<any>;
  apiUpload(path: string, formData: FormData): Promise<any>;
  requireAuth(): Promise<any>;
  logout(): Promise<void>;
  toast(message: string, type?: ToastType): void;
  escapeHtml(value: unknown): string;
  label(value: unknown): string;
  formatDate(value?: string | null): string;
  formatDateTime(value?: string | null): string;
  timeAgo(value?: string | null): string;
  daysUntil(value?: string | null): string | null;
  dueDays(value?: string | null): number | null;
  icon(name: string, className?: string): string;
  spinner(className?: string): string;
  statusBadge(status: string): string;
  statusDot(status: string): string;
  matchBadge(score?: number | null, stale?: boolean): string;
  matchStyle(score: number): string;
  verdictBadge(verdict: string): string;
  initTheme(): string;
  toggleTheme(): boolean;
  t(key: string): string;
  addStrings(dict: Record<string, { id: string; en: string }>): void;
  lang(): "id" | "en";
  onLangChange(fn: () => void): void;
  applyLanguage(lang: string): void;
  initLangToggle(container: HTMLElement | null): void;
  STATUS_ORDER: string[];
  STATUS_STYLES: Record<string, string>;
  STATUS_DOTS: Record<string, string>;
}

interface SearchJob {
  url?: string;
  title?: string;
  company?: string;
  location?: string;
  requirements?: string;
  closed?: boolean;
}

interface Window {
  _lastJobs?: SearchJob[];
}
