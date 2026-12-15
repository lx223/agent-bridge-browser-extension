import { readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CHROME_WEB_STORE_URL,
  HOME_TITLE,
  NPM_URL,
  PAGES,
  PRODUCT_NAME,
  RELEASES_URL,
  REPO_URL,
  SITE_URL,
  SOCIAL_IMAGE,
  SOCIAL_IMAGE_ALT,
  type AnalyticsConfig,
  type PageConfig,
} from './config.ts';
import { pngSize } from './images.ts';
import { assetUrl, classifyLink, htmlLink, markdownHref } from './links.ts';
import { renderMarkdown, rewriteMarkdownLinks, type Decorations, type RenderedMarkdown } from './markdown.ts';
import { renderPage } from './template.ts';
import { linkTarget, snippetName, storeUrl } from './tracking.ts';

export interface BuildOptions {
  analytics?: AnalyticsConfig;
}

function sizeAttributes(repoRoot: string, repoPath: string): Record<string, string> {
  const size = pngSize(readFileSync(path.join(repoRoot, repoPath)));
  return size ? { width: String(size.width), height: String(size.height) } : {};
}

function pageDecorations(repoRoot: string, page: PageConfig): Decorations {
  let images = 0;
  return {
    link: (href) => {
      const target = linkTarget(href);
      return target ? { 'data-track': target } : undefined;
    },
    code: (text) => ({ 'data-snippet': snippetName(text) }),
    image: (href) => {
      const target = classifyLink(href, page.source);
      const size = target.kind === 'asset' ? sizeAttributes(repoRoot, target.repoPath) : {};
      images += 1;
      return images === 1 ? { ...size, fetchpriority: 'high' } : { ...size, loading: 'lazy', decoding: 'async' };
    },
  };
}

interface BuiltPage {
  page: PageConfig;
  rendered: RenderedMarkdown;
}

function structuredData(built: BuiltPage, version: string): object {
  const url = SITE_URL + built.page.slug;
  if (built.page.slug === '') {
    return {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: PRODUCT_NAME,
      description: built.rendered.description,
      url,
      applicationCategory: 'BrowserApplication',
      operatingSystem: 'Windows, macOS, Linux',
      softwareVersion: version,
      image: assetUrl(SOCIAL_IMAGE),
      screenshot: assetUrl(SOCIAL_IMAGE),
      license: 'https://www.gnu.org/licenses/agpl-3.0.html',
      installUrl: CHROME_WEB_STORE_URL,
      downloadUrl: RELEASES_URL,
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      sameAs: [CHROME_WEB_STORE_URL, REPO_URL, NPM_URL],
    };
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: built.rendered.title,
    description: built.rendered.description,
    url,
    isPartOf: { '@type': 'WebSite', name: PRODUCT_NAME, url: SITE_URL },
  };
}

function llmsTxt(pages: BuiltPage[]): string {
  const [home] = pages;
  const lines = [
    `# ${PRODUCT_NAME}`,
    '',
    `> ${home.rendered.description}`,
    '',
    `${PRODUCT_NAME} is a Chrome and Safari extension plus a local MCP server (\`agent-browser-bridge-mcp\` on npm). It lets Claude Code, Claude Desktop, Cursor, VS Code and other MCP clients read and organise the user's real browser tabs, history, bookmarks and pages.`,
    '',
    '## Docs',
    '',
    ...pages.map((built) => `- [${built.rendered.title}](${SITE_URL}${built.page.slug}index.md): ${built.rendered.description}`),
    '',
    '## Optional',
    '',
    `- [Chrome Web Store listing](${storeUrl('markdown')}): install the extension in Chrome, Edge, Brave and other Chromium browsers`,
    `- [Source code](${REPO_URL})`,
    `- [Latest release](${RELEASES_URL})`,
    `- [MCP server on npm](${NPM_URL})`,
    '',
  ];
  return lines.join('\n');
}

function sitemap(pages: BuiltPage[]): string {
  const urls = pages.map((built) => `  <url><loc>${SITE_URL}${built.page.slug}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export async function buildSite(repoRoot: string, outDir: string, options: BuildOptions = {}): Promise<string[]> {
  await rm(outDir, { recursive: true, force: true });
  const written: string[] = [];
  const write = async (relativePath: string, content: string) => {
    const target = path.join(outDir, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
    written.push(relativePath);
  };

  const extensionPackage = JSON.parse(await readFile(path.join(repoRoot, 'packages/extension/package.json'), 'utf8'));
  const version: string = extensionPackage.version;

  const assets = new Set([SOCIAL_IMAGE]);
  const socialImage = { url: assetUrl(SOCIAL_IMAGE), alt: SOCIAL_IMAGE_ALT, ...sizeAttributes(repoRoot, SOCIAL_IMAGE) };

  const pages: BuiltPage[] = [];
  for (const page of PAGES) {
    const markdown = await readFile(path.join(repoRoot, page.source), 'utf8');
    const rewriteLink = (link: { href: string; text: string }) => {
      const target = classifyLink(link.href, page.source);
      if (target.kind === 'asset') assets.add(target.repoPath);
      return htmlLink(link, page);
    };
    const parsed = renderMarkdown(markdown, rewriteLink, pageDecorations(repoRoot, page));
    const rendered = { ...parsed, description: page.description ?? parsed.description };
    const built = { page, rendered };
    pages.push(built);
    await write(
      `${page.slug}index.html`,
      renderPage({
        page,
        documentTitle: page.slug === '' ? HOME_TITLE : `${rendered.title} · ${PRODUCT_NAME}`,
        title: rendered.title,
        description: rendered.description,
        canonical: SITE_URL + page.slug,
        bodyHtml: rendered.html,
        landing:
          page.slug === ''
            ? {
                headline: rendered.tagline ?? rendered.title,
                introHtml: rendered.introHtml,
                mediaHtml: rendered.mediaHtml,
                sectionsHtml: rendered.sectionsHtml,
              }
            : undefined,
        socialImage,
        structuredData: structuredData(built, version),
        analytics: options.analytics,
      }),
    );
    await write(`${page.slug}index.md`, rewriteMarkdownLinks(markdown, (href) => markdownHref(href, page)));
  }

  await write('llms.txt', llmsTxt(pages));
  await write('sitemap.xml', sitemap(pages));
  await write('.nojekyll', '');

  for (const repoPath of assets) {
    const target = path.join(outDir, repoPath);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(repoRoot, repoPath), target);
    written.push(repoPath);
  }

  await copyFile(path.join(repoRoot, 'site/style.css'), path.join(outDir, 'style.css'));
  written.push('style.css');
  await copyFile(path.join(repoRoot, 'site/site.js'), path.join(outDir, 'site.js'));
  written.push('site.js');
  await copyFile(path.join(repoRoot, 'packages/extension/icons/icon.svg'), path.join(outDir, 'icon.svg'));
  written.push('icon.svg');

  return written;
}
