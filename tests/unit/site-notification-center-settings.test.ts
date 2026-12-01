import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { codeText, tableCode } from '../../apps/site/src/lib/code-table';
import { codeTable, codeTokens } from '../../apps/site/src/lib/code-tokens';
import {
  CENTER_BACKDROPS,
  CENTER_SIDES,
  centerPreviewKey,
  notificationCenterCode,
  notificationCenterCodes,
  notificationCenterPreviewMarkdown,
} from '../../apps/site/src/lib/notification-center-settings';

/**
 * The code of the notification center's Preview: what each combination of the controls writes,
 * that a default is left out, and that every code compiles against the installed wrapper.
 */
const root = fileURLToPath(new URL('../../', import.meta.url));

describe('site notification center preview code', () => {
  it('writes the panel over the app\'s list with every default left out', () => {
    const list = '  center={center}\n  notifications={notifications}\n  onDismiss={dismiss}\n  onClear={clear}\n  onRead={markRead}\n';
    expect(notificationCenterCode({ side: 'right', backdrop: 'blur' })).toBe(`<NotificationCenter\n${list}/>`);
    expect(notificationCenterCode({ side: 'left', backdrop: 'blur' })).toBe(`<NotificationCenter\n${list}  side="left"\n/>`);
    expect(notificationCenterCode({ side: 'right', backdrop: 'none' })).toBe(`<NotificationCenter\n${list}  backdrop="none"\n/>`);
    expect(notificationCenterCode({ side: 'left', backdrop: 'tint' })).toBe(`<NotificationCenter\n${list}  side="left"\n  backdrop="tint"\n/>`);
  });

  it('offers every side and backdrop, the defaults first', () => {
    expect(CENTER_SIDES.map((option) => option.value)).toEqual(['right', 'left']);
    expect(CENTER_BACKDROPS.map((option) => option.value)).toEqual(['blur', 'tint', 'none']);
  });

  it('has a code for every combination of the controls, and the table gives each back token for token', async () => {
    const codes = notificationCenterCodes();
    expect(Object.keys(codes)).toHaveLength(2 * 3);
    expect(new Set(Object.values(codes)).size).toBe(6);
    expect(codes[centerPreviewKey({ side: 'left', backdrop: 'none' })]).toBe(notificationCenterCode({ side: 'left', backdrop: 'none' }));
    const table = await codeTable(codes);
    for (const [key, source] of Object.entries(codes)) {
      const lines = tableCode(table, key);
      expect(lines.map(codeText).join('\n'), key).toBe(source);
      expect(lines, key).toEqual(await codeTokens(source));
    }
  });

  it('describes the Preview for agents: the address, what the buttons do, a code, and what each control sets', () => {
    const markdown = notificationCenterPreviewMarkdown('https://cloudlet.dev/docs/components/notification-center#preview');
    expect(markdown).toContain('Live preview at https://cloudlet.dev/docs/components/notification-center#preview:');
    for (const name of ['`onDismiss`', '`onClear`', '`onRead`', '`group`']) expect(markdown).toContain(name);
    expect(markdown).toContain(`\`\`\`tsx\n${notificationCenterCode({ side: 'left', backdrop: 'tint' })}\n\`\`\``);
    expect(markdown).toContain('- `side`: `right` (the default), `left`;');
    expect(markdown).toContain('- `backdrop`: `blur` (the default');
    expect(markdown).not.toMatch(/persist|center\.add|Toaster/u);
  });

  it('types every code against the installed wrapper', async () => {
    // tsc on a scratch project with the site's own settings and the files the CLI installs.
    await mkdir(`${root}artifacts`, { recursive: true });
    const dir = await mkdtemp(`${root}artifacts/center-preview-`);
    const check = async (codes: readonly string[]) => {
      const source = [
        "import { NotificationCenter, type NotificationItem, type UseNotificationCenterResult } from '@/components/ui/notification-center';",
        '',
        'declare const center: UseNotificationCenterResult;',
        'declare const notifications: NotificationItem[];',
        'declare const dismiss: (id: string) => void;',
        'declare const clear: (ids: readonly string[]) => void;',
        'declare const markRead: (ids: readonly string[]) => void;',
        '',
        'export const codes = [',
        ...codes.map((code) => `  ${code},`),
        '];',
        '',
      ].join('\n');
      await writeFile(`${dir}/codes.tsx`, source);
      const config = {
        extends: `${root}apps/site/tsconfig.typecheck.json`,
        compilerOptions: {
          noEmit: true,
          incremental: false,
          plugins: [],
          paths: {
            '@/*': [`${root}apps/site/src/*`],
            '@cloudlet/toast': [`${root}packages/toast/src/index.ts`],
            '@cloudlet/toast/center': [`${root}packages/toast/src/center.ts`],
          },
        },
        include: [],
        files: [`${root}apps/site/src/types/next.d.ts`, './codes.tsx'],
      };
      await writeFile(`${dir}/tsconfig.json`, JSON.stringify(config));
      const run = spawnSync(process.execPath, [`${root}node_modules/typescript/bin/tsc`, '--project', `${dir}/tsconfig.json`, '--pretty', 'false'], { encoding: 'utf8' });
      return { status: run.status, output: `${run.stdout}${run.stderr}`.trim() };
    };
    try {
      expect(await check(Object.values(notificationCenterCodes()))).toEqual({ status: 0, output: '' });
      // The check bites: a side outside the union is an error.
      const wrong = await check([notificationCenterCode({ side: 'left', backdrop: 'blur' }).replace('"left"', '"top"')]);
      expect(wrong.status).not.toBe(0);
      expect(wrong.output).toMatch(/"top"/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
