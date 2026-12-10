import { GoogleGenAI, Type } from '@google/genai';
import type { CapturedScreen, SuggestedAction } from '../src/shared/types.ts';

interface ClassifiedScreenResult {
  screenId: string;
  moduleName: string;
  className: string;
  suggestedActions: SuggestedAction[];
}

export interface ClassificationResponse {
  screens: CapturedScreen[];
  aiPowered: boolean;
  notice?: string;
}

export async function classifyScreensWithGemini(
  screens: CapturedScreen[]
): Promise<ClassificationResponse> {
  if (screens.length === 0) {
    return { screens, aiPowered: false };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      screens,
      aiPowered: false,
      notice: 'Using URL-based architectural clustering (no GEMINI_API_KEY configured).',
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const compactPayload = screens.map((s) => ({
    screenId: s.id,
    url: s.url,
    routePath: s.routePath,
    title: s.title,
    currentModule: s.moduleName,
    currentClass: s.className,
    elements: s.elements.slice(0, 30).map((el) => ({
      id: el.id,
      friendlyName: el.friendlyName,
      elementType: el.elementType,
      region: el.region,
      label: el.label || el.ariaName || el.placeholder || el.text || '',
    })),
  }));

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze these captured web application screens and organize them into clean, idiomatic E2E Page Object Model (POM) modules based on the application's functional architecture.

Rules:
1. Assign each screen a concise lowercase moduleName (e.g. "auth", "dashboard", "orders", "catalog", "settings", "billing", "navigation", "users").
2. Assign a PascalCase className ending in "Page" or "Component" (e.g. "LoginPage", "MfaVerificationPage", "OrdersListPage").
3. Propose 1 to 3 high-value E2E user workflow methods per screen (e.g. "loginWithCredentials", "verifyMfaCode", "filterOrdersByStatus").
4. CRITICAL: Every step's locatorId MUST strictly match one of the provided element "id" values for that screen. Never invent locatorIds.

Captured screens JSON:
${JSON.stringify(compactPayload)}`,
      config: {
        systemInstruction:
          'You are a principal QA automation architect designing clean, modular Page Object Models for Playwright and Selenium.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              screenId: { type: Type.STRING },
              moduleName: { type: Type.STRING },
              className: { type: Type.STRING },
              suggestedActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    methodName: { type: Type.STRING },
                    description: { type: Type.STRING },
                    steps: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          locatorId: { type: Type.STRING },
                          action: { type: Type.STRING },
                          paramName: { type: Type.STRING },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '[]').trim()) as ClassifiedScreenResult[];
    const byId = new Map(parsed.map((item) => [item.screenId, item]));

    const updated = screens.map((screen) => {
      const match = byId.get(screen.id);
      if (!match) return screen;

      const validElementIds = new Set(screen.elements.map((e) => e.id));
      const cleanActions: SuggestedAction[] = (match.suggestedActions || [])
        .map((act) => ({
          methodName: act.methodName || 'performAction',
          description: act.description || '',
          steps: (act.steps || [])
            .filter((st) => validElementIds.has(st.locatorId))
            .map((st) => ({
              locatorId: st.locatorId,
              action: (['fill', 'click', 'select', 'check', 'waitFor'].includes(st.action)
                ? st.action
                : 'click') as 'fill' | 'click' | 'select' | 'check' | 'waitFor',
              paramName: st.paramName,
            })),
        }))
        .filter((act) => act.steps.length > 0);

      const cleanModule = (match.moduleName || screen.moduleName)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '') || screen.moduleName;

      const rawClass = (match.className || screen.className).replace(/[^a-zA-Z0-9]/g, '');
      const cleanClass = rawClass
        ? rawClass.charAt(0).toUpperCase() + rawClass.slice(1)
        : screen.className;

      return {
        ...screen,
        moduleName: cleanModule,
        className: cleanClass,
        suggestedActions: cleanActions.length > 0 ? cleanActions : screen.suggestedActions,
      };
    });

    return { screens: updated, aiPowered: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gemini classification failed';
    return {
      screens,
      aiPowered: false,
      notice: `AI categorization unavailable (${message}); kept deterministic module grouping.`,
    };
  }
}
