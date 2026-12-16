export interface NoteTemplate {
  id: string;
  name: string;
  description: string;
  content: string;
}

export interface TemplateContext {
  title: string;
  author?: string;
  now?: Date;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatLocalTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Replaces {{date}}, {{time}}, {{title}}, {{author}} once at insertion time
 * without mutating the source template.
 */
export function renderTemplate(
  templateContent: string,
  ctx: TemplateContext
): string {
  const now = ctx.now ?? new Date();
  const replacements: Record<string, string> = {
    date: formatLocalDate(now),
    time: formatLocalTime(now),
    title: ctx.title || '제목 없음',
    author: ctx.author || '작성자',
  };

  return templateContent.replace(
    /\{\{\s*(date|time|title|author)\s*\}\}/g,
    (_, key: string) => replacements[key] ?? ''
  );
}
