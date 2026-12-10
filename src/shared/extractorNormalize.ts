import type { ElementKind, ExtractedLocator, LocatorStrategy, PageRegion } from './types.ts';

export interface RawExtractedElement {
  elementType: ElementKind;
  region: PageRegion;
  tagName: string;
  inputType?: string;
  testId?: string;
  ariaRole?: string;
  ariaName?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  cssSelector: string;
  xpathSelector: string;
  recommendedStrategy: LocatorStrategy;
  matchCount: number;
  seedName: string;
}

export interface RawPageExtraction {
  url: string;
  title: string;
  headings: string[];
  elements: RawExtractedElement[];
}

export interface PageExtractionOutput {
  url: string;
  routePath: string;
  title: string;
  headings: string[];
  elements: ExtractedLocator[];
}

function toCamel(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, chr: string) => chr.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '');
  if (!cleaned) return 'element';
  const res = cleaned.charAt(0).toLowerCase() + cleaned.slice(1);
  return /^[0-9]/.test(res) ? `el${res}` : res;
}

export function inferModuleAndClass(
  urlStr: string,
  title: string,
  headings?: string[]
): {
  moduleName: string;
  className: string;
  routePath: string;
} {
  let routePath = '/';
  let pathPart = '/';
  let hashPart = '';
  let searchPart = '';

  try {
    const parsed = new URL(urlStr);
    pathPart = parsed.pathname || '/';
    searchPart = parsed.search || '';
    hashPart = parsed.hash && parsed.hash.length > 1 ? parsed.hash : '';
    const cleanPath = pathPart.length > 1 ? pathPart.replace(/\/+$/, '') : pathPart;
    routePath = `${cleanPath}${searchPart}${hashPart}`;
  } catch {
    routePath = '/';
  }

  const hashPath = hashPart.replace(/^#!?\/?/, '');
  const queryHints: string[] = [];
  if (searchPart) {
    try {
      const sp = new URLSearchParams(searchPart);
      for (const key of ['page', 'view', 'tab', 'module', 'section', 'screen', 'action', 'route']) {
        const val = sp.get(key);
        if (val) queryHints.push(val);
      }
    } catch {
      // ignore malformed query
    }
  }

  const rawSegments = [
    ...pathPart.split('/'),
    ...hashPath.split('/'),
    ...queryHints,
  ].filter(
    (s) =>
      s &&
      !/^[0-9]+$/.test(s) &&
      !/^[0-9a-f-]{16,}$/i.test(s) &&
      !/^(index|home)\.(html?|php|aspx?)$/i.test(s)
  );

  const primaryHeading = headings && headings.length > 0 ? headings[0] : '';
  const lowerAll = `${routePath} ${title} ${primaryHeading}`.toLowerCase();

  let moduleName = 'general';
  if (/login|signin|sign-in|auth|mfa|otp|2fa|register|signup|forgot|password/.test(lowerAll)) {
    moduleName = 'auth';
  } else if (/order|cart|checkout|payment|invoice|billing/.test(lowerAll)) {
    moduleName = 'orders';
  } else if (/setting|profile|account|security|preference|team|user|role|admin/.test(lowerAll)) {
    moduleName = 'settings';
  } else if (/dashboard|overview|analytics|metric|report|summary/.test(lowerAll)) {
    moduleName = 'dashboard';
  } else if (/product|catalog|inventory|item|store|shop/.test(lowerAll)) {
    moduleName = 'catalog';
  } else if (rawSegments.length > 0) {
    moduleName = rawSegments[0].toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'general';
  }

  const lastSeg =
    rawSegments[rawSegments.length - 1] ||
    primaryHeading ||
    title ||
    'Home';
  const rawBase = lastSeg
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, c: string) => c.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '');
  const pascal = rawBase ? rawBase.charAt(0).toUpperCase() + rawBase.slice(1) : 'Home';
  const className = pascal.endsWith('Page') ? pascal : `${pascal}Page`;

  return { moduleName, className, routePath: routePath || '/' };
}

export function normalizeRawExtraction(
  raw: RawPageExtraction,
  overrideUrl?: string
): PageExtractionOutput {
  const effectiveUrl = overrideUrl && overrideUrl.trim() ? overrideUrl.trim() : raw.url;
  const { routePath } = inferModuleAndClass(effectiveUrl, raw.title, raw.headings);
  const usedNames = new Map<string, number>();

  const elements: ExtractedLocator[] = (raw.elements || []).map((item, idx) => {
    let baseName = toCamel(item.seedName || item.tagName || 'element');
    if (baseName.length < 3) {
      baseName = `${item.elementType}${idx + 1}`;
    }
    const count = usedNames.get(baseName) || 0;
    usedNames.set(baseName, count + 1);
    const friendlyName = count === 0 ? baseName : `${baseName}${count + 1}`;

    return {
      id: `el-${Date.now().toString(36)}-${idx}`,
      friendlyName,
      elementType: item.elementType,
      region: item.region,
      tagName: item.tagName,
      inputType: item.inputType,
      testId: item.testId,
      ariaRole: item.ariaRole,
      ariaName: item.ariaName,
      label: item.label,
      placeholder: item.placeholder,
      text: item.text,
      cssSelector: item.cssSelector,
      xpathSelector: item.xpathSelector,
      recommendedStrategy: item.recommendedStrategy,
      activeStrategy: item.recommendedStrategy,
      matchCount: item.matchCount,
      included: item.elementType !== 'heading',
    };
  });

  return {
    url: effectiveUrl,
    routePath,
    title: raw.title,
    headings: raw.headings || [],
    elements,
  };
}
