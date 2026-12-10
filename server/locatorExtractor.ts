import type { Page } from 'playwright-core';
import {
  inferModuleAndClass,
  normalizeRawExtraction,
  type PageExtractionOutput,
  type RawExtractedElement,
  type RawPageExtraction,
} from '../src/shared/extractorNormalize.ts';

export {
  inferModuleAndClass,
  normalizeRawExtraction,
  type PageExtractionOutput,
  type RawExtractedElement,
  type RawPageExtraction,
};

// Self-contained browser script string to prevent bundler __name helper injection inside page.evaluate
export const BROWSER_EXTRACT_SCRIPT = `(() => {
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };

  const cleanText = (str) => (str || '').replace(/\\s+/g, ' ').trim();

  const escapeAttr = (str) => String(str).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');

  const getRegion = (el) => {
    if (el.closest('[role="dialog"], dialog, .modal, [aria-modal="true"]')) return 'modal';
    if (el.closest('nav, [role="navigation"]')) return 'nav';
    if (el.closest('header, [role="banner"]')) return 'header';
    if (el.closest('aside, [role="complementary"]')) return 'sidebar';
    if (el.closest('footer, [role="contentinfo"]')) return 'footer';
    if (el.closest('form')) return 'form';
    return 'main';
  };

  const getAssociatedLabel = (el) => {
    const ariaLabel = cleanText(el.getAttribute('aria-label'));
    if (ariaLabel) return ariaLabel;
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy.split(/\\s+/).map((id) => {
        const ref = document.getElementById(id);
        return ref ? cleanText(ref.textContent) : '';
      }).filter(Boolean);
      if (parts.length > 0) return parts.join(' ');
    }
    if (el.id) {
      try {
        const lbl = document.querySelector('label[for="' + escapeAttr(el.id) + '"]');
        if (lbl) return cleanText(lbl.textContent);
      } catch {}
    }
    const parentLabel = el.closest('label');
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true);
      clone.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
      const txt = cleanText(clone.textContent);
      if (txt) return txt;
    }
    return '';
  };

  const getImplicitRole = (el) => {
    const explicit = cleanText(el.getAttribute('role'));
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'search') return 'searchbox';
      if (type === 'range') return 'slider';
      if (type !== 'hidden') return 'textbox';
    }
    if (/^h[1-6]$/.test(tag)) return 'heading';
    return '';
  };

  const getAccessibleName = (el, label) => {
    if (label) return label;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && (el.type === 'submit' || el.type === 'button' || el.type === 'reset')) {
      if (el.value) return cleanText(el.value);
    }
    const title = cleanText(el.getAttribute('title'));
    const txt = cleanText(el.innerText || el.textContent);
    if (txt && txt.length <= 80) return txt;
    const alt = cleanText(el.getAttribute('alt'));
    if (alt) return alt;
    if (title) return title;
    return '';
  };

  const isStableId = (id) => {
    if (!id) return false;
    if (/^[0-9]/.test(id)) return false;
    if (/(:r[0-9a-z]+:|react-aria|headlessui|radix-)/i.test(id)) return false;
    if (/[0-9]{5,}/.test(id)) return false;
    return /^[a-zA-Z_][a-zA-Z0-9_-]{1,50}$/.test(id);
  };

  const buildCssSelector = (el) => {
    const tag = el.tagName.toLowerCase();
    const testId = el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-cy');
    if (testId) {
      const attr = el.hasAttribute('data-testid') ? 'data-testid' : el.hasAttribute('data-test') ? 'data-test' : 'data-cy';
      return '[' + attr + '="' + escapeAttr(testId) + '"]';
    }
    if (isStableId(el.id)) {
      return '#' + CSS.escape(el.id);
    }
    const name = el.getAttribute('name');
    if (name && document.querySelectorAll(tag + '[name="' + escapeAttr(name) + '"]').length === 1) {
      return tag + '[name="' + escapeAttr(name) + '"]';
    }
    const aria = el.getAttribute('aria-label');
    if (aria && document.querySelectorAll(tag + '[aria-label="' + escapeAttr(aria) + '"]').length === 1) {
      return tag + '[aria-label="' + escapeAttr(aria) + '"]';
    }
    const parts = [];
    let curr = el;
    let depth = 0;
    while (curr && curr.nodeType === 1 && curr.tagName.toLowerCase() !== 'html' && depth < 4) {
      const cTag = curr.tagName.toLowerCase();
      if (isStableId(curr.id)) {
        parts.unshift('#' + CSS.escape(curr.id));
        break;
      }
      let sel = cTag;
      const type = curr.getAttribute('type');
      if (cTag === 'input' && type) sel += '[type="' + escapeAttr(type) + '"]';
      const parent = curr.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === curr.tagName);
        if (siblings.length > 1) {
          sel += ':nth-of-type(' + (siblings.indexOf(curr) + 1) + ')';
        }
      }
      parts.unshift(sel);
      curr = parent;
      depth++;
    }
    return parts.join(' > ');
  };

  const buildXpath = (el, role, name, testId, label) => {
    const tag = el.tagName.toLowerCase();
    if (testId) return '//*[@data-testid="' + testId.replace(/"/g, '') + '" or @data-test="' + testId.replace(/"/g, '') + '"]';
    if (isStableId(el.id)) return '//' + tag + '[@id="' + el.id + '"]';
    const nameAttr = el.getAttribute('name');
    if (nameAttr) return '//' + tag + '[@name="' + nameAttr.replace(/"/g, '') + '"]';
    if (label && tag !== 'button' && tag !== 'a') {
      return '//' + tag + '[@aria-label="' + label.replace(/"/g, '') + '" or @placeholder="' + label.replace(/"/g, '') + '"]';
    }
    const txt = cleanText(el.innerText || el.textContent);
    if ((tag === 'button' || tag === 'a') && txt && txt.length <= 50 && !txt.includes('"')) {
      return '//' + tag + '[normalize-space()="' + txt + '"]';
    }
    const segs = [];
    let curr = el;
    let depth = 0;
    while (curr && curr.nodeType === 1 && depth < 4) {
      const cTag = curr.tagName.toLowerCase();
      if (isStableId(curr.id)) {
        segs.unshift('//' + cTag + '[@id="' + curr.id + '"]');
        return segs.join('/');
      }
      const parent = curr.parentElement;
      let idx = 1;
      if (parent) {
        const same = Array.from(parent.children).filter((s) => s.tagName === curr.tagName);
        idx = same.indexOf(curr) + 1;
        segs.unshift(same.length > 1 ? cTag + '[' + idx + ']' : cTag);
      } else {
        segs.unshift(cTag);
      }
      curr = parent;
      depth++;
    }
    return '//' + segs.join('/');
  };

  const selector = [
    'button',
    'a[href]',
    'input:not([type="hidden"])',
    'select',
    'textarea',
    '[role="button"]',
    '[role="link"]',
    '[role="textbox"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="combobox"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[data-testid]',
    'h1',
    'h2'
  ].join(', ');

  const candidates = Array.from(document.querySelectorAll(selector)).filter((el) => {
    if (!isVisible(el)) return false;
    if (el.tagName.toLowerCase() === 'a' && el.getAttribute('href') === '#') {
      return cleanText(el.textContent).length > 0;
    }
    return true;
  });

  const seenNodes = new Set();
  const rawElements = [];

  for (const el of candidates) {
    if (seenNodes.has(el)) continue;
    seenNodes.add(el);
    if (rawElements.length >= 65) break;

    const tagName = el.tagName.toLowerCase();
    const inputType = tagName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : undefined;
    const testId = cleanText(
      el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-cy') || el.getAttribute('data-qa')
    ) || undefined;
    const label = getAssociatedLabel(el) || undefined;
    const placeholder = cleanText(el.getAttribute('placeholder')) || undefined;
    const ariaRole = getImplicitRole(el) || undefined;
    const ariaName = getAccessibleName(el, label) || undefined;
    const rawText = cleanText(el.innerText || el.textContent);
    const text = rawText && rawText.length <= 70 ? rawText : undefined;

    if (tagName === 'div' && el.hasAttribute('data-testid') && !ariaRole && (!text || text.length > 60)) {
      // Only include data-testid containers if concise or interactive
      if (!el.querySelector('input, button, a')) continue;
    }

    let elementType = 'container';
    if (tagName === 'button' || ariaRole === 'button' || inputType === 'submit' || inputType === 'button') {
      elementType = 'button';
    } else if (tagName === 'a' || ariaRole === 'link' || ariaRole === 'tab' || ariaRole === 'menuitem') {
      elementType = 'link';
    } else if (tagName === 'select' || ariaRole === 'combobox') {
      elementType = 'select';
    } else if (inputType === 'checkbox' || ariaRole === 'checkbox' || ariaRole === 'switch') {
      elementType = 'checkbox';
    } else if (inputType === 'radio' || ariaRole === 'radio') {
      elementType = 'radio';
    } else if (tagName === 'input' || tagName === 'textarea' || ariaRole === 'textbox' || ariaRole === 'searchbox') {
      elementType = 'input';
    } else if (/^h[1-6]$/.test(tagName)) {
      elementType = 'heading';
    }

    const cssSelector = buildCssSelector(el);
    const xpathSelector = buildXpath(el, ariaRole, ariaName, testId, label);

    let recommendedStrategy = 'css';
    if (testId) {
      recommendedStrategy = 'testId';
    } else if (elementType === 'input' && label) {
      recommendedStrategy = 'label';
    } else if (elementType === 'input' && placeholder) {
      recommendedStrategy = 'placeholder';
    } else if (ariaRole && ariaName && ariaName.length <= 50) {
      recommendedStrategy = 'role';
    } else if (label) {
      recommendedStrategy = 'label';
    } else if (placeholder) {
      recommendedStrategy = 'placeholder';
    } else if (text && text.length <= 45) {
      recommendedStrategy = 'text';
    }

    let matchCount = 1;
    try {
      if (recommendedStrategy === 'testId' && testId) {
        matchCount = document.querySelectorAll('[data-testid="' + escapeAttr(testId) + '"], [data-test="' + escapeAttr(testId) + '"], [data-cy="' + escapeAttr(testId) + '"]').length;
      } else if (recommendedStrategy === 'role' && ariaRole && ariaName) {
        const matches = candidates.filter((other) => {
          const r = getImplicitRole(other);
          const l = getAssociatedLabel(other);
          const n = getAccessibleName(other, l);
          return r === ariaRole && n === ariaName;
        });
        matchCount = Math.max(1, matches.length);
      } else if (recommendedStrategy === 'label' && label) {
        const matches = candidates.filter((other) => getAssociatedLabel(other) === label);
        matchCount = Math.max(1, matches.length);
      } else if (recommendedStrategy === 'placeholder' && placeholder) {
        matchCount = document.querySelectorAll('[placeholder="' + escapeAttr(placeholder) + '"]').length;
      } else if (recommendedStrategy === 'text' && text) {
        const matches = candidates.filter((other) => cleanText(other.innerText || other.textContent) === text);
        matchCount = Math.max(1, matches.length);
      } else {
        matchCount = document.querySelectorAll(cssSelector).length;
      }
    } catch {
      matchCount = 1;
    }

    const suffix =
      elementType === 'button' ? 'Button' :
      elementType === 'link' ? 'Link' :
      elementType === 'select' ? 'Select' :
      elementType === 'checkbox' ? 'Checkbox' :
      elementType === 'radio' ? 'Radio' :
      elementType === 'input' ? 'Input' :
      elementType === 'heading' ? 'Heading' : 'Element';

    const nameBasis = label || ariaName || placeholder || testId || el.getAttribute('name') || el.id || text || tagName;
    const seedName = (nameBasis.slice(0, 32) + ' ' + suffix).trim();

    rawElements.push({
      elementType,
      region: getRegion(el),
      tagName,
      inputType,
      testId,
      ariaRole,
      ariaName,
      label,
      placeholder,
      text,
      cssSelector,
      xpathSelector,
      recommendedStrategy,
      matchCount,
      seedName,
    });
  }

  const headings = Array.from(document.querySelectorAll('h1, h2'))
    .filter(isVisible)
    .map((h) => cleanText(h.textContent))
    .filter(Boolean)
    .slice(0, 5);

  return {
    url: window.location.href,
    title: document.title || headings[0] || window.location.pathname,
    headings,
    elements: rawElements,
  };
})()`;

export async function extractLocatorsFromPage(page: Page): Promise<PageExtractionOutput> {
  const raw = (await page.evaluate(BROWSER_EXTRACT_SCRIPT)) as RawPageExtraction;
  return normalizeRawExtraction(raw);
}
