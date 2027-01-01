export type ScrapeFormat = 'markdown' | 'html' | 'text';

export interface ScrapeParams {
  url: string;
  /** Default `"markdown"`. */
  format?: ScrapeFormat;
  /** Milliseconds to wait for JS rendering. Default 0. */
  waitFor?: number;
  /** CSS selector to extract a specific element. */
  selector?: string;
}

/**
 * Documented for the default markdown format only. Which field carries the
 * body for `format: "html" | "text"` is not documented, hence `content`/`format`
 * and the index signature.
 */
export interface ScrapeData {
  url: string;
  statusCode: number;
  title?: string;
  markdown?: string;
  metadata?: { description?: string; ogTitle?: string; [key: string]: unknown };
  content?: string;
  format?: ScrapeFormat;
  [key: string]: unknown;
}

export type ScrapeJsParams = ScrapeParams;


export interface ScrapeJsData {
  url: string;
  statusCode: number;
  /** Page content in the requested format. */
  content: string;
  format: ScrapeFormat;
}

export interface ScreenshotParams {
  url: string;
  /** The whole page instead of the visible part. */
  fullPage?: boolean;
  selector?: string;
  /** Browser window size, 100-4000. Default 1920 x 1080. */
  width?: number;
  height?: number;
}

export interface ScreenshotData {
  url: string;
  /** Base64 PNG. */
  image: string;
  width: number;
  height: number;
}
