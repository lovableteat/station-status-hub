export type DatasheetArchiveFormat = "zip" | "7z";

export interface DatasheetArchiveFile {
  /** Relative archive path, for example 0201-011R000/0201-011R000.pdf. */
  path: string;
  data: Uint8Array;
}

export interface DatasheetArchiveRequest {
  files: DatasheetArchiveFile[];
  format: DatasheetArchiveFormat;
}

export type DatasheetArchiveResponse =
  | { type: "progress"; percent: number }
  | { type: "complete"; bytes: ArrayBuffer }
  | { type: "error"; message: string };
