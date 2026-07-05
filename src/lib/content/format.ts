import type { ContentItem, ContentBlock } from './types.ts'
import {
  sanitizeContentImageUrl,
  sanitizeInternalContentHref,
} from './sanitize.ts'

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/**
 * 格式化单个 ISO 日期字符串
 */
export function formatDate(isoDate: string): string {
  return dateFormatter.format(new Date(isoDate))
}

/**
 * 格式化内容日期（优先发布时间）
 */
export function formatContentDate(content: ContentItem): string {
  return formatDate(content.publishedAt ?? content.updatedAt)
}

/**
 * 获取内容类型的显示标签
 */
export function getTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    post: '长文',
    knowledge: '知识',
    dynamic: '动态',
  }
  return labels[type] ?? type
}

/**
 * 获取内容类型的样式标识
 */
export function getTypeTone(type: string): string {
  const tones: Record<string, string> = {
    post: 'blog',
    knowledge: 'knowledge',
    dynamic: 'dynamic',
  }
  return tones[type] ?? type
}

/**
 * 转义 HTML 特殊字符，所有进入 HTML 字符串的动态值都必须经过它
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w一-鿿]+/g, '-')
    .replace(/^-|-$/g, '')
}

function headingLevel(level: unknown): 2 | 3 | 4 {
  return level === 2 || level === 3 || level === 4 ? level : 2
}

/**
 * 将内容块数组转换为 HTML 字符串
 */
export function renderBodyToHtml(body: ContentBlock[]): string {
  return body
    .map((block) => {
      switch (block.type) {
        case 'heading': {
          const level = headingLevel(block.level)
          return `<h${level} id="${escapeHtml(headingId(block.text))}">${escapeHtml(block.text)}</h${level}>`
        }
        case 'paragraph':
          return `<p>${escapeHtml(block.text)}</p>`
        case 'code':
          return `<pre><code class="language-${escapeHtml(block.lang ?? '')}">${escapeHtml(block.text)}</code></pre>`
        case 'list':
          return `<ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
        case 'callout':
          return `<blockquote class="callout callout-${escapeHtml(block.variant ?? 'info')}">${escapeHtml(block.text)}</blockquote>`
        case 'image':
          return renderImageBlock(block)
        case 'quote':
          return `<blockquote>${escapeHtml(block.text)}</blockquote>`
        case 'table':
          return renderTableBlock(block)
        case 'internalLink':
          return renderInternalLinkBlock(block)
        case 'mermaid':
          return `<pre class="mermaid">${escapeHtml(block.text)}</pre>`
        case 'math':
          return block.display
            ? `<div class="math math-display">${escapeHtml(block.text)}</div>`
            : `<span class="math">${escapeHtml(block.text)}</span>`
        case 'custom':
          return ''
        default:
          // 数据库来源的块类型可能超出当前联合类型，运行时静默跳过
          return ''
      }
    })
    .join('\n')
}

function renderTableBlock(block: Extract<ContentBlock, { type: 'table' }>): string {
  if (block.headers.length === 0) {
    return ''
  }

  const headers = block.headers
    .map((header) => `<th>${escapeHtml(header)}</th>`)
    .join('')
  const rows = block.rows
    .map((row) => (
      `<tr>${block.headers
        .map((_, index) => `<td>${escapeHtml(row[index] ?? '')}</td>`)
        .join('')}</tr>`
    ))
    .join('')

  return `<table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`
}

function renderInternalLinkBlock(
  block: Extract<ContentBlock, { type: 'internalLink' }>,
): string {
  const href = sanitizeInternalContentHref(block.href)

  if (!href) {
    return ''
  }

  return `<p><a href="${escapeHtml(href)}" data-content-id="${escapeHtml(block.contentId)}">${escapeHtml(block.text)}</a></p>`
}

function renderImageBlock(block: Extract<ContentBlock, { type: 'image' }>): string {
  const url = sanitizeContentImageUrl(block.url)

  if (!url) {
    return ''
  }

  const responsiveAttrs = createResponsiveImageAttrs(url)

  return `<figure><img src="${escapeHtml(url)}"${responsiveAttrs} alt="${escapeHtml(block.alt ?? '')}" loading="lazy" decoding="async" />${block.alt ? `<figcaption>${escapeHtml(block.alt)}</figcaption>` : ''}</figure>`
}

function createResponsiveImageAttrs(url: string): string {
  const width = mediaVariantWidth(url)

  if (!width) {
    return ''
  }

  return ` srcset="${escapeHtml(url)} ${width}w" sizes="(min-width: 768px) 720px, 100vw"`
}

function mediaVariantWidth(url: string): number | undefined {
  const match = /\/media\/[^/]+\/[^/]*?(\d+)w$/.exec(url)

  return match?.[1] ? Number(match[1]) : undefined
}
