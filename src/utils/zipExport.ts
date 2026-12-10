import JSZip from 'jszip';
import type { FrameworkTarget, GeneratedPomFile } from '../shared/types.ts';
import { FRAMEWORK_OPTIONS } from '../shared/types.ts';

export async function downloadPomZip(
  files: GeneratedPomFile[],
  framework: FrameworkTarget
): Promise<void> {
  const zip = new JSZip();
  const fwMeta = FRAMEWORK_OPTIONS.find((f) => f.id === framework);

  for (const file of files) {
    zip.file(file.filePath, file.code);
  }

  const pageImports = files
    .filter((f) => f.screenId)
    .map((f) => `- \`${f.filePath}\` (${f.locatorCount} locators)`)
    .join('\n');

  const readme = `# PageCraft Generated Page Objects

Framework: ${fwMeta?.label || framework}
Generated: ${new Date().toISOString()}

## Included Modules

${pageImports}

## Usage Notes

- Semantic locators (\`testId\`, \`role\`, \`label\`, \`placeholder\`) are prioritized for test resilience.
- All page classes extend \`BasePage\` for shared navigation and readiness helpers.
`;

  zip.file('README.md', readme);

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `pagecraft-${framework}-pom.zip`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
