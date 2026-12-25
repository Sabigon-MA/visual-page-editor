// ステータスバーに出すコードの位置（style.css · 14行15列）
export function cursorLabel(c: { file: string; line: number; column: number }): string {
  return `${c.file.split('/').pop()} · ${c.line}行${c.column}列`;
}
