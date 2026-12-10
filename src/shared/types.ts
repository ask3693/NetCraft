export type FrameworkTarget =
  | 'playwright-js'
  | 'playwright-ts'
  | 'playwright-py'
  | 'selenium-js'
  | 'selenium-py'
  | 'selenium-java';

export type LocatorStrategy =
  | 'testId'
  | 'role'
  | 'label'
  | 'placeholder'
  | 'text'
  | 'css'
  | 'xpath';

export type ElementKind =
  | 'button'
  | 'input'
  | 'link'
  | 'select'
  | 'checkbox'
  | 'radio'
  | 'heading'
  | 'text'
  | 'container';

export type PageRegion =
  | 'header'
  | 'nav'
  | 'sidebar'
  | 'modal'
  | 'form'
  | 'main'
  | 'footer';

export interface ExtractedLocator {
  id: string;
  friendlyName: string;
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
  activeStrategy: LocatorStrategy;
  customSelector?: string;
  matchCount: number;
  included: boolean;
}

export interface SuggestedActionStep {
  locatorId: string;
  action: 'fill' | 'click' | 'select' | 'check' | 'waitFor';
  paramName?: string;
}

export interface SuggestedAction {
  methodName: string;
  description: string;
  steps: SuggestedActionStep[];
}

export interface CapturedScreen {
  id: string;
  url: string;
  routePath: string;
  title: string;
  moduleName: string;
  className: string;
  capturedAt: string;
  thumbnailDataUrl?: string;
  elements: ExtractedLocator[];
  suggestedActions?: SuggestedAction[];
  isSharedComponent?: boolean;
}

export interface GeneratedPomFile {
  filePath: string;
  moduleName: string;
  className: string;
  screenId?: string;
  language: 'javascript' | 'typescript' | 'python' | 'java';
  code: string;
  locatorCount: number;
}

export interface BrowserSessionInfo {
  sessionId: string;
  currentUrl: string;
  pageTitle: string;
  canGoBack: boolean;
  canGoForward: boolean;
  viewportWidth: number;
  viewportHeight: number;
}

export interface CrawlProgressEvent {
  status: 'running' | 'completed' | 'error';
  visitedCount: number;
  maxPages: number;
  currentUrl: string;
  discoveredQueue: number;
  capturedScreen?: CapturedScreen;
  message?: string;
}

export const FRAMEWORK_OPTIONS: ReadonlyArray<{
  id: FrameworkTarget;
  label: string;
  shortLabel: string;
  language: 'javascript' | 'typescript' | 'python' | 'java';
}> = [
  { id: 'playwright-js', label: 'Playwright (JavaScript)', shortLabel: 'Playwright JS', language: 'javascript' },
  { id: 'playwright-ts', label: 'Playwright (TypeScript)', shortLabel: 'Playwright TS', language: 'typescript' },
  { id: 'playwright-py', label: 'Playwright (Python)', shortLabel: 'Playwright Py', language: 'python' },
  { id: 'selenium-js', label: 'Selenium (JavaScript)', shortLabel: 'Selenium JS', language: 'javascript' },
  { id: 'selenium-py', label: 'Selenium (Python)', shortLabel: 'Selenium Py', language: 'python' },
  { id: 'selenium-java', label: 'Selenium (Java)', shortLabel: 'Selenium Java', language: 'java' },
];
