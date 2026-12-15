import { Marked, Renderer, type Token, type Tokens } from 'marked';

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity])
    .replace(/\s+/g, ' ')
    .trim();
}

export function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

export interface RenderedMarkdown {
  title: string;
  description: string;
  html: string;
  tagline?: string;
  introHtml: string;
  mediaHtml: string;
  sectionsHtml: string;
}

const SHORT_DESCRIPTION = 80;

export interface LinkParts {
  href: string;
  text: string;
}

export interface Decorations {
  link?: (href: string) => Record<string, string> | undefined;
  code?: (text: string) => Record<string, string> | undefined;
  image?: (href: string) => Record<string, string> | undefined;
}

function soleChild(token: Token, type: string): Token | undefined {
  if (token.type !== 'paragraph') return undefined;
  const children = (token as Tokens.Paragraph).tokens;
  return children.length === 1 && children[0].type === type ? children[0] : undefined;
}

function attributes(values: Record<string, string> | undefined): string {
  if (!values) return '';
  return Object.entries(values)
    .map(([name, value]) => ` ${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
    .join('');
}

export function renderMarkdown(
  markdown: string,
  rewriteLink: (link: LinkParts) => LinkParts,
  decorations: Decorations = {},
): RenderedMarkdown {
  const usedIds = new Map<string, number>();
  const imageAttributes = new Map<Token, string>();
  const marked = new Marked({
    gfm: true,
    renderer: {
      link(token) {
        const extra = attributes(decorations.link?.(token.href));
        if (!extra) return false;
        return Renderer.prototype.link.call(this, token).replace(/^<a /, `<a${extra} `);
      },
      image(token) {
        const extra = imageAttributes.get(token);
        if (!extra) return false;
        return Renderer.prototype.image.call(this, token).replace(/^<img /, `<img${extra} `);
      },
      code(token) {
        const extra = attributes(decorations.code?.(token.text));
        if (!extra) return false;
        return Renderer.prototype.code.call(this, token).replace(/^<pre>/, `<pre${extra}>`);
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const base = githubSlug(htmlToText(inner));
        const seen = usedIds.get(base) ?? 0;
        usedIds.set(base, seen + 1);
        const id = seen === 0 ? base : `${base}-${seen}`;
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
    },
  });

  const tokens = marked.lexer(markdown);
  marked.walkTokens(tokens, (token) => {
    if (token.type === 'image') {
      const image = token as Tokens.Image;
      imageAttributes.set(image, attributes(decorations.image?.(image.href)));
      image.href = rewriteLink({ href: image.href, text: image.text }).href;
    }
    if (token.type === 'link') {
      const link = token as Tokens.Link;
      const rewritten = rewriteLink({ href: link.href, text: link.text });
      link.href = rewritten.href;
      if (rewritten.text !== link.text) {
        link.text = rewritten.text;
        link.tokens = [{ type: 'text', raw: rewritten.text, text: rewritten.text, escaped: false }];
      }
    }
  });

  const titleIndex = tokens.findIndex((token) => token.type === 'heading' && (token as Tokens.Heading).depth === 1);
  if (titleIndex === -1) throw new Error('Markdown page has no level 1 heading');
  const [titleToken] = tokens.splice(titleIndex, 1) as Tokens.Heading[];
  const title = htmlToText(marked.parser([paragraphOf(titleToken)]));

  const paragraphs = tokens.filter((token): token is Tokens.Paragraph => token.type === 'paragraph');
  let description = paragraphs.length > 0 ? htmlToText(marked.parser([paragraphs[0]])) : title;
  if (description.length < SHORT_DESCRIPTION && paragraphs.length > 1) {
    description = `${description} ${htmlToText(marked.parser([paragraphs[1]]))}`;
  }

  const firstSection = tokens.findIndex((token) => token.type === 'heading' && (token as Tokens.Heading).depth === 2);
  const leadTokens = firstSection === -1 ? tokens : tokens.slice(0, firstSection);
  const sectionsHtml = firstSection === -1 ? '' : marked.parser(tokens.slice(firstSection));
  const taglineToken = leadTokens.find((token) => soleChild(token, 'strong'));
  const mediaToken = leadTokens.find((token) => soleChild(token, 'image'));
  const lead = leadTokens.map((token) => ({ token, html: marked.parser([token]) }));
  const htmlOf = (keep: (token: Token) => boolean) =>
    lead
      .filter((part) => keep(part.token))
      .map((part) => part.html)
      .join('');

  return {
    title,
    description,
    html: htmlOf(() => true) + sectionsHtml,
    tagline: taglineToken ? htmlToText(marked.parser([paragraphOf(soleChild(taglineToken, 'strong') as Tokens.Strong)])) : undefined,
    introHtml: htmlOf((token) => token !== taglineToken && token !== mediaToken),
    mediaHtml: htmlOf((token) => token === mediaToken),
    sectionsHtml,
  };
}

function paragraphOf(source: Tokens.Heading | Tokens.Strong): Token {
  return { type: 'paragraph', raw: source.raw, text: source.text, tokens: source.tokens };
}

export function rewriteMarkdownLinks(markdown: string, rewriteHref: (href: string) => string): string {
  return markdown
    .split(/(```[\s\S]*?```)/)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(/\]\(([^)\s]+)/g, (_match, href: string) => `](${rewriteHref(href)}`),
    )
    .join('');
}
