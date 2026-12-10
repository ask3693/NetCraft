import type {
  CapturedScreen,
  ExtractedLocator,
  FrameworkTarget,
  GeneratedPomFile,
  LocatorStrategy,
  SuggestedAction,
} from './types.ts';

function escapeSingle(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ').trim();
}

function escapeDouble(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

function toCamelCase(input: string): string {
  const cleaned = input
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, chr: string) => chr.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '');
  if (!cleaned) return 'element';
  const first = cleaned.charAt(0).toLowerCase() + cleaned.slice(1);
  return /^[0-9]/.test(first) ? `el${first}` : first;
}

function toPascalCase(input: string): string {
  const camel = toCamelCase(input);
  return camel.charAt(0).toUpperCase() + camel.slice(1);
}

function toSnakeCase(input: string): string {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || 'element';
}

function sanitizeModuleDir(moduleName: string): string {
  return moduleName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'common';
}

export function formatLocatorExpression(
  el: ExtractedLocator,
  framework: FrameworkTarget
): string {
  const strategy: LocatorStrategy = el.activeStrategy || el.recommendedStrategy;
  if (el.customSelector && el.customSelector.trim().length > 0) {
    const custom = el.customSelector.trim();
    if (framework === 'playwright-js' || framework === 'playwright-ts') {
      return `this.page.locator('${escapeSingle(custom)}')`;
    }
    if (framework === 'playwright-py') {
      return `self.page.locator("${escapeDouble(custom)}")`;
    }
    if (framework === 'selenium-js') {
      return custom.startsWith('//') || custom.startsWith('(')
        ? `By.xpath('${escapeSingle(custom)}')`
        : `By.css('${escapeSingle(custom)}')`;
    }
    if (framework === 'selenium-py') {
      return custom.startsWith('//') || custom.startsWith('(')
        ? `(By.XPATH, "${escapeDouble(custom)}")`
        : `(By.CSS_SELECTOR, "${escapeDouble(custom)}")`;
    }
    return custom.startsWith('//') || custom.startsWith('(')
      ? `By.xpath("${escapeDouble(custom)}")`
      : `By.cssSelector("${escapeDouble(custom)}")`;
  }

  const isPlaywright = framework.startsWith('playwright-');
  const isPy = framework.endsWith('-py');

  if (isPlaywright) {
    const prefix = isPy ? 'self.page' : 'this.page';
    const q = isPy ? '"' : "'";
    const esc = isPy ? escapeDouble : escapeSingle;

    switch (strategy) {
      case 'testId':
        if (el.testId) return `${prefix}.get_by_test_id(${q}${esc(el.testId)}${q})`.replace(
          isPy ? 'get_by_test_id' : 'get_by_test_id',
          isPy ? 'get_by_test_id' : 'getByTestId'
        );
        break;
      case 'role':
        if (el.ariaRole) {
          const method = isPy ? 'get_by_role' : 'getByRole';
          if (el.ariaName) {
            return isPy
              ? `${prefix}.${method}("${esc(el.ariaRole)}", name="${esc(el.ariaName)}")`
              : `${prefix}.${method}('${esc(el.ariaRole)}', { name: '${esc(el.ariaName)}' })`;
          }
          return `${prefix}.${method}(${q}${esc(el.ariaRole)}${q})`;
        }
        break;
      case 'label':
        if (el.label) {
          const method = isPy ? 'get_by_label' : 'getByLabel';
          return `${prefix}.${method}(${q}${esc(el.label)}${q})`;
        }
        break;
      case 'placeholder':
        if (el.placeholder) {
          const method = isPy ? 'get_by_placeholder' : 'getByPlaceholder';
          return `${prefix}.${method}(${q}${esc(el.placeholder)}${q})`;
        }
        break;
      case 'text':
        if (el.text) {
          const method = isPy ? 'get_by_text' : 'getByText';
          return `${prefix}.${method}(${q}${esc(el.text)}${q})`;
        }
        break;
      case 'xpath':
        return `${prefix}.locator(${q}${esc(el.xpathSelector)}${q})`;
      case 'css':
      default:
        return `${prefix}.locator(${q}${esc(el.cssSelector)}${q})`;
    }
    return `${prefix}.locator(${q}${esc(el.cssSelector)}${q})`;
  }

  // Selenium targets: translate semantic intent to resilient CSS or XPath
  let seleniumKind: 'css' | 'xpath' = 'css';
  let seleniumExpr = el.cssSelector;

  if (strategy === 'testId' && el.testId) {
    seleniumKind = 'css';
    seleniumExpr = `[data-testid="${el.testId}"], [data-test="${el.testId}"], [data-cy="${el.testId}"]`;
  } else if (strategy === 'label' && el.label) {
    seleniumKind = 'css';
    seleniumExpr = `[aria-label="${el.label}"]`;
    if (el.xpathSelector && el.xpathSelector.includes('@id')) {
      seleniumKind = 'xpath';
      seleniumExpr = el.xpathSelector;
    }
  } else if (strategy === 'placeholder' && el.placeholder) {
    seleniumKind = 'css';
    seleniumExpr = `${el.tagName}[placeholder="${el.placeholder}"]`;
  } else if (strategy === 'role' && el.ariaRole && el.ariaName) {
    seleniumKind = 'xpath';
    seleniumExpr = el.xpathSelector;
  } else if (strategy === 'text' && el.text) {
    seleniumKind = 'xpath';
    seleniumExpr = `//${el.tagName}[contains(normalize-space(), "${el.text.replace(/"/g, '\\"')}")]`;
  } else if (strategy === 'xpath') {
    seleniumKind = 'xpath';
    seleniumExpr = el.xpathSelector;
  }

  if (framework === 'selenium-js') {
    return seleniumKind === 'xpath'
      ? `By.xpath('${escapeSingle(seleniumExpr)}')`
      : `By.css('${escapeSingle(seleniumExpr)}')`;
  }
  if (framework === 'selenium-py') {
    return seleniumKind === 'xpath'
      ? `(By.XPATH, "${escapeDouble(seleniumExpr)}")`
      : `(By.CSS_SELECTOR, "${escapeDouble(seleniumExpr)}")`;
  }
  return seleniumKind === 'xpath'
    ? `By.xpath("${escapeDouble(seleniumExpr)}")`
    : `By.cssSelector("${escapeDouble(seleniumExpr)}")`;
}

function buildDefaultActions(screen: CapturedScreen): SuggestedAction[] {
  if (screen.suggestedActions && screen.suggestedActions.length > 0) {
    return screen.suggestedActions;
  }

  const included = screen.elements.filter((e) => e.included);
  const actions: SuggestedAction[] = [];

  const inputs = included.filter(
    (e) => e.elementType === 'input' || e.elementType === 'select'
  );
  const primaryBtn = included.find(
    (e) =>
      e.elementType === 'button' &&
      /submit|sign|log|save|continue|next|verify|confirm|search|apply|create/i.test(
        e.friendlyName + ' ' + (e.text || '') + ' ' + (e.ariaName || '')
      )
  );

  if (inputs.length >= 2 && primaryBtn) {
    actions.push({
      methodName: `submit${screen.className.replace(/Page$/, '')}Form`,
      description: `Fill ${inputs.slice(0, 4).map((i) => i.friendlyName).join(', ')} and trigger ${primaryBtn.friendlyName}`,
      steps: [
        ...inputs.slice(0, 4).map((inp) => ({
          locatorId: inp.id,
          action: (inp.elementType === 'select' ? 'select' : 'fill') as 'select' | 'fill',
          paramName: inp.friendlyName.replace(/(Input|Field|Select)$/i, '') || inp.friendlyName,
        })),
        { locatorId: primaryBtn.id, action: 'click' },
      ],
    });
  }

  for (const el of included.slice(0, 10)) {
    if (el.elementType === 'button') {
      actions.push({
        methodName: `click${toPascalCase(el.friendlyName)}`,
        description: `Click ${el.ariaName || el.text || el.friendlyName}`,
        steps: [{ locatorId: el.id, action: 'click' }],
      });
    } else if (el.elementType === 'link') {
      actions.push({
        methodName: `open${toPascalCase(el.friendlyName)}`,
        description: `Navigate via ${el.ariaName || el.text || el.friendlyName}`,
        steps: [{ locatorId: el.id, action: 'click' }],
      });
    } else if (el.elementType === 'input') {
      const param = toCamelCase(el.friendlyName.replace(/(Input|Field)$/i, '') || 'value');
      actions.push({
        methodName: `fill${toPascalCase(el.friendlyName)}`,
        description: `Enter text into ${el.label || el.placeholder || el.friendlyName}`,
        steps: [{ locatorId: el.id, action: 'fill', paramName: param }],
      });
    }
  }

  return actions;
}

function generateBasePage(framework: FrameworkTarget): GeneratedPomFile {
  switch (framework) {
    case 'playwright-js':
      return {
        filePath: 'pages/BasePage.js',
        moduleName: 'core',
        className: 'BasePage',
        language: 'javascript',
        locatorCount: 0,
        code: `export class BasePage {
  /**
   * @param {import('@playwright/test').Page} page
   */
  constructor(page) {
    this.page = page;
  }

  async goto(path = '/') {
    await this.page.goto(path, { waitUntil: 'domcontentloaded' });
  }

  async waitForReady() {
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }
}
`,
      };
    case 'playwright-ts':
      return {
        filePath: 'pages/BasePage.ts',
        moduleName: 'core',
        className: 'BasePage',
        language: 'typescript',
        locatorCount: 0,
        code: `import type { Page } from '@playwright/test';

export class BasePage {
  protected readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async goto(path = '/'): Promise<void> {
    await this.page.goto(path, { waitUntil: 'domcontentloaded' });
  }

  async waitForReady(): Promise<void> {
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }
}
`,
      };
    case 'playwright-py':
      return {
        filePath: 'pages/base_page.py',
        moduleName: 'core',
        className: 'BasePage',
        language: 'python',
        locatorCount: 0,
        code: `from playwright.sync_api import Page


class BasePage:
    def __init__(self, page: Page) -> None:
        self.page = page

    def goto(self, path: str = "/") -> None:
        self.page.goto(path, wait_until="domcontentloaded")

    def wait_for_ready(self) -> None:
        self.page.wait_for_load_state("networkidle")
`,
      };
    case 'selenium-js':
      return {
        filePath: 'pages/BasePage.js',
        moduleName: 'core',
        className: 'BasePage',
        language: 'javascript',
        locatorCount: 0,
        code: `import { until } from 'selenium-webdriver';

export class BasePage {
  constructor(driver, timeout = 10000) {
    this.driver = driver;
    this.timeout = timeout;
  }

  async goto(url) {
    await this.driver.get(url);
  }

  async find(locator) {
    await this.driver.wait(until.elementLocated(locator), this.timeout);
    const el = await this.driver.findElement(locator);
    await this.driver.wait(until.elementIsVisible(el), this.timeout);
    return el;
  }

  async click(locator) {
    const el = await this.find(locator);
    await el.click();
  }

  async fill(locator, value) {
    const el = await this.find(locator);
    await el.clear();
    await el.sendKeys(value);
  }
}
`,
      };
    case 'selenium-py':
      return {
        filePath: 'pages/base_page.py',
        moduleName: 'core',
        className: 'BasePage',
        language: 'python',
        locatorCount: 0,
        code: `from selenium.webdriver.remote.webdriver import WebDriver
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC


class BasePage:
    def __init__(self, driver: WebDriver, timeout: int = 10) -> None:
        self.driver = driver
        self.wait = WebDriverWait(driver, timeout)

    def goto(self, url: str) -> None:
        self.driver.get(url)

    def find(self, locator: tuple):
        return self.wait.until(EC.visibility_of_element_located(locator))

    def click(self, locator: tuple) -> None:
        self.wait.until(EC.element_to_be_clickable(locator)).click()

    def fill(self, locator: tuple, value: str) -> None:
        el = self.find(locator)
        el.clear()
        el.send_keys(value)
`,
      };
    case 'selenium-java':
      return {
        filePath: 'src/main/java/pages/BasePage.java',
        moduleName: 'core',
        className: 'BasePage',
        language: 'java',
        locatorCount: 0,
        code: `package pages;

import org.openqa.selenium.By;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;
import java.time.Duration;

public class BasePage {
    protected final WebDriver driver;
    protected final WebDriverWait wait;

    public BasePage(WebDriver driver) {
        this.driver = driver;
        this.wait = new WebDriverWait(driver, Duration.ofSeconds(10));
    }

    public void gotoUrl(String url) {
        driver.get(url);
    }

    protected WebElement find(By locator) {
        return wait.until(ExpectedConditions.visibilityOfElementLocated(locator));
    }

    protected void click(By locator) {
        wait.until(ExpectedConditions.elementToBeClickable(locator)).click();
    }

    protected void fill(By locator, String value) {
        WebElement el = find(locator);
        el.clear();
        el.sendKeys(value);
    }
}
`,
      };
  }
}

function generateScreenFile(
  screen: CapturedScreen,
  framework: FrameworkTarget
): GeneratedPomFile {
  const modDir = sanitizeModuleDir(screen.moduleName);
  const className = toPascalCase(screen.className || 'CapturedPage');
  const included = screen.elements.filter((e) => e.included);
  const elementMap = new Map(included.map((e) => [e.id, e]));
  const actions = buildDefaultActions(screen).filter((act) =>
    act.steps.every((s) => elementMap.has(s.locatorId))
  );

  if (framework === 'playwright-js' || framework === 'playwright-ts') {
    const isTs = framework === 'playwright-ts';
    const ext = isTs ? 'ts' : 'js';
    const locatorLines = included
      .map((el) => {
        const expr = formatLocatorExpression(el, framework);
        return `    this.${toCamelCase(el.friendlyName)} = ${expr};`;
      })
      .join('\n');

    const tsFieldDecls = isTs
      ? included
          .map((el) => `  readonly ${toCamelCase(el.friendlyName)}: Locator;`)
          .join('\n') + '\n\n'
      : '';

    const methodBlocks = actions
      .map((act) => {
        const params = act.steps
          .filter((s) => s.paramName)
          .map((s) => (isTs ? `${toCamelCase(s.paramName!)}: string` : toCamelCase(s.paramName!)));
        const uniqueParams = Array.from(new Set(params));
        const stepLines = act.steps
          .map((step) => {
            const target = elementMap.get(step.locatorId)!;
            const prop = `this.${toCamelCase(target.friendlyName)}`;
            if (step.action === 'fill') {
              return `    await ${prop}.fill(${toCamelCase(step.paramName || 'value')});`;
            }
            if (step.action === 'select') {
              return `    await ${prop}.selectOption(${toCamelCase(step.paramName || 'option')});`;
            }
            if (step.action === 'check') {
              return `    await ${prop}.check();`;
            }
            if (step.action === 'waitFor') {
              return `    await ${prop}.waitFor({ state: 'visible' });`;
            }
            return `    await ${prop}.click();`;
          })
          .join('\n');

        return `  async ${toCamelCase(act.methodName)}(${uniqueParams.join(', ')})${isTs ? ': Promise<void>' : ''} {
${stepLines}
  }`;
      })
      .join('\n\n');

    const imports = isTs
      ? `import type { Locator, Page } from '@playwright/test';\nimport { BasePage } from '../BasePage';`
      : `import { BasePage } from '../BasePage.js';`;

    const code = `${imports}

export class ${className} extends BasePage {
${tsFieldDecls}  ${isTs ? 'constructor(page: Page) {' : '/**\n   * @param {import(\'@playwright/test\').Page} page\n   */\n  constructor(page) {'}
    super(page);
    this.routePath = '${escapeSingle(screen.routePath || '/')}';
${locatorLines}
  }

  async open()${isTs ? ': Promise<void>' : ''} {
    await this.goto(this.routePath);
    await this.waitForReady();
  }
${methodBlocks ? '\n' + methodBlocks : ''}
}
`;
    return {
      filePath: `pages/${modDir}/${className}.${ext}`,
      moduleName: modDir,
      className,
      screenId: screen.id,
      language: isTs ? 'typescript' : 'javascript',
      code,
      locatorCount: included.length,
    };
  }

  if (framework === 'playwright-py') {
    const fileSnake = toSnakeCase(className);
    const locatorLines = included
      .map((el) => {
        const expr = formatLocatorExpression(el, framework);
        return `        self.${toSnakeCase(el.friendlyName)} = ${expr}`;
      })
      .join('\n');

    const methodBlocks = actions
      .map((act) => {
        const params = act.steps
          .filter((s) => s.paramName)
          .map((s) => `${toSnakeCase(s.paramName!)}: str`);
        const uniqueParams = ['self', ...Array.from(new Set(params))];
        const stepLines = act.steps
          .map((step) => {
            const target = elementMap.get(step.locatorId)!;
            const prop = `self.${toSnakeCase(target.friendlyName)}`;
            if (step.action === 'fill') {
              return `        ${prop}.fill(${toSnakeCase(step.paramName || 'value')})`;
            }
            if (step.action === 'select') {
              return `        ${prop}.select_option(${toSnakeCase(step.paramName || 'option')})`;
            }
            if (step.action === 'check') {
              return `        ${prop}.check()`;
            }
            if (step.action === 'waitFor') {
              return `        ${prop}.wait_for(state="visible")`;
            }
            return `        ${prop}.click()`;
          })
          .join('\n');

        return `    def ${toSnakeCase(act.methodName)}(${uniqueParams.join(', ')}) -> None:\n${stepLines}`;
      })
      .join('\n\n');

    const code = `from playwright.sync_api import Page
from pages.base_page import BasePage


class ${className}(BasePage):
    ROUTE_PATH = "${escapeDouble(screen.routePath || '/')}"

    def __init__(self, page: Page) -> None:
        super().__init__(page)
${locatorLines || '        pass'}

    def open(self) -> None:
        self.goto(self.ROUTE_PATH)
        self.wait_for_ready()
${methodBlocks ? '\n' + methodBlocks : ''}
`;
    return {
      filePath: `pages/${modDir}/${fileSnake}.py`,
      moduleName: modDir,
      className,
      screenId: screen.id,
      language: 'python',
      code,
      locatorCount: included.length,
    };
  }

  if (framework === 'selenium-js') {
    const locatorLines = included
      .map((el) => `    this.${toCamelCase(el.friendlyName)} = ${formatLocatorExpression(el, framework)};`)
      .join('\n');

    const methodBlocks = actions
      .map((act) => {
        const params = Array.from(
          new Set(act.steps.filter((s) => s.paramName).map((s) => toCamelCase(s.paramName!)))
        );
        const stepLines = act.steps
          .map((step) => {
            const target = elementMap.get(step.locatorId)!;
            const prop = `this.${toCamelCase(target.friendlyName)}`;
            if (step.action === 'fill' || step.action === 'select') {
              return `    await this.fill(${prop}, ${toCamelCase(step.paramName || 'value')});`;
            }
            if (step.action === 'waitFor') {
              return `    await this.find(${prop});`;
            }
            return `    await this.click(${prop});`;
          })
          .join('\n');
        return `  async ${toCamelCase(act.methodName)}(${params.join(', ')}) {\n${stepLines}\n  }`;
      })
      .join('\n\n');

    const code = `import { By } from 'selenium-webdriver';
import { BasePage } from '../BasePage.js';

export class ${className} extends BasePage {
  constructor(driver) {
    super(driver);
    this.routePath = '${escapeSingle(screen.routePath || '/')}';
${locatorLines}
  }

  async open(baseUrl) {
    await this.goto(\`\${baseUrl}\${this.routePath}\`);
  }
${methodBlocks ? '\n' + methodBlocks : ''}
}
`;
    return {
      filePath: `pages/${modDir}/${className}.js`,
      moduleName: modDir,
      className,
      screenId: screen.id,
      language: 'javascript',
      code,
      locatorCount: included.length,
    };
  }

  if (framework === 'selenium-py') {
    const fileSnake = toSnakeCase(className);
    const locatorLines = included
      .map((el) => `    ${toSnakeCase(el.friendlyName).toUpperCase()} = ${formatLocatorExpression(el, framework)}`)
      .join('\n');

    const methodBlocks = actions
      .map((act) => {
        const params = Array.from(
          new Set(act.steps.filter((s) => s.paramName).map((s) => `${toSnakeCase(s.paramName!)}: str`))
        );
        const stepLines = act.steps
          .map((step) => {
            const target = elementMap.get(step.locatorId)!;
            const prop = `self.${toSnakeCase(target.friendlyName).toUpperCase()}`;
            if (step.action === 'fill' || step.action === 'select') {
              return `        self.fill(${prop}, ${toSnakeCase(step.paramName || 'value')})`;
            }
            if (step.action === 'waitFor') {
              return `        self.find(${prop})`;
            }
            return `        self.click(${prop})`;
          })
          .join('\n');
        return `    def ${toSnakeCase(act.methodName)}(${['self', ...params].join(', ')}) -> None:\n${stepLines}`;
      })
      .join('\n\n');

    const code = `from selenium.webdriver.common.by import By
from pages.base_page import BasePage


class ${className}(BasePage):
    ROUTE_PATH = "${escapeDouble(screen.routePath || '/')}"
${locatorLines ? '\n' + locatorLines : ''}

    def open(self, base_url: str) -> None:
        self.goto(f"{base_url}{self.ROUTE_PATH}")
${methodBlocks ? '\n' + methodBlocks : ''}
`;
    return {
      filePath: `pages/${modDir}/${fileSnake}.py`,
      moduleName: modDir,
      className,
      screenId: screen.id,
      language: 'python',
      code,
      locatorCount: included.length,
    };
  }

  // Selenium Java
  const pkgName = modDir.replace(/[^a-z0-9]/g, '');
  const locatorLines = included
    .map((el) => `    private final By ${toCamelCase(el.friendlyName)} = ${formatLocatorExpression(el, framework)};`)
    .join('\n');

  const methodBlocks = actions
    .map((act) => {
      const params = Array.from(
        new Set(act.steps.filter((s) => s.paramName).map((s) => `String ${toCamelCase(s.paramName!)}`))
      );
      const stepLines = act.steps
        .map((step) => {
          const target = elementMap.get(step.locatorId)!;
          const prop = toCamelCase(target.friendlyName);
          if (step.action === 'fill' || step.action === 'select') {
            return `        fill(${prop}, ${toCamelCase(step.paramName || 'value')});`;
          }
          if (step.action === 'waitFor') {
            return `        find(${prop});`;
          }
          return `        click(${prop});`;
        })
        .join('\n');
      return `    public void ${toCamelCase(act.methodName)}(${params.join(', ')}) {\n${stepLines}\n    }`;
    })
    .join('\n\n');

  const code = `package pages.${pkgName};

import org.openqa.selenium.By;
import org.openqa.selenium.WebDriver;
import pages.BasePage;

public class ${className} extends BasePage {
    public static final String ROUTE_PATH = "${escapeDouble(screen.routePath || '/')}";

${locatorLines}

    public ${className}(WebDriver driver) {
        super(driver);
    }

    public void open(String baseUrl) {
        gotoUrl(baseUrl + ROUTE_PATH);
    }
${methodBlocks ? '\n' + methodBlocks : ''}
}
`;
  return {
    filePath: `src/main/java/pages/${pkgName}/${className}.java`,
    moduleName: modDir,
    className,
    screenId: screen.id,
    language: 'java',
    code,
    locatorCount: included.length,
  };
}

export function generatePomProject(
  screens: CapturedScreen[],
  framework: FrameworkTarget
): GeneratedPomFile[] {
  if (screens.length === 0) return [];
  const basePage = generateBasePage(framework);
  const usedPaths = new Map<string, number>();
  const pageFiles = screens.map((screen) => {
    const baseName = toPascalCase(screen.className || 'CapturedPage');
    const modKey = `${sanitizeModuleDir(screen.moduleName)}/${baseName.toLowerCase()}`;
    const count = usedPaths.get(modKey) || 0;
    usedPaths.set(modKey, count + 1);
    const dedupedScreen =
      count === 0
        ? screen
        : { ...screen, className: `${baseName.replace(/Page$/, '')}${count + 1}Page` };
    return generateScreenFile(dedupedScreen, framework);
  });
  return [basePage, ...pageFiles];
}
