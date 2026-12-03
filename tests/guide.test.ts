import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AccountRole } from '@ptc/shared';
import { getRoleGuide, ROLE_GUIDES } from '../apps/web/src/lib/guideContent';

const MAIN_ROLES: AccountRole[] = ['admin', 'scheduler', 'teacher', 'student'];
const ALL_ROLES: AccountRole[] = [...MAIN_ROLES, 'viewer'];

/** Parse App.tsx's actual ROLE_MENUS and NAV_SECTIONS ids so the guide stays locked to real visibility. */
function readAppMenus() {
  const src = readFileSync(resolve(import.meta.dirname, '../apps/web/src/App.tsx'), 'utf8');

  const navBlock = src.match(/const NAV_SECTIONS[\s\S]*?^];/m)?.[0] ?? '';
  const allNavIds = Array.from(navBlock.matchAll(/\{\s*id:\s*'([^']+)'/g), (m) => m[1]);

  const roleBlock = src.match(/const ROLE_MENUS[\s\S]*?^};/m)?.[0] ?? '';
  const roleMenus: Partial<Record<AccountRole, string[]>> = {};
  for (const m of roleBlock.matchAll(/(scheduler|teacher|student|admin|viewer):\s*\[([^\]]+)\]/g)) {
    const role = m[1] as AccountRole;
    roleMenus[role] = Array.from(m[2].matchAll(/'([^']+)'/g), (x) => x[1]);
  }

  const visibleFor = (role: AccountRole) => {
    const allowed = roleMenus[role];
    return allNavIds.filter((id) => (allowed ? allowed.includes(id) : id !== 'issues'));
  };

  return { src, allNavIds, roleMenus, visibleFor };
}

describe('Role-specific usage guide (GuidePage)', () => {
  const app = readAppMenus();

  it('wires the guide menu and route in App.tsx for every main role', () => {
    expect(app.allNavIds).toContain('guide');
    expect(app.src).toContain("case 'guide':");
    expect(app.src).toContain('GuidePage');

    for (const role of MAIN_ROLES) {
      expect(app.visibleFor(role)).toContain('guide');
    }
    // Student default landing tab remains weekly (not overridden by guide)
    expect(app.roleMenus.student?.[0]).toBe('weekly');
  });

  it('gives every role complete Thai content that differs across accounts', () => {
    const headlines = new Set<string>();
    const missions = new Set<string>();
    const menuSets = new Set<string>();

    for (const role of ALL_ROLES) {
      const guide = getRoleGuide(role);
      expect(guide).toBe(ROLE_GUIDES[role]);
      expect(guide.role).toBe(role);
      expect(guide.roleLabel.length).toBeGreaterThan(0);
      expect(guide.headline.length).toBeGreaterThan(10);
      expect(guide.mission.length).toBeGreaterThan(20);
      expect(guide.concepts.length).toBeGreaterThanOrEqual(2);
      expect(guide.steps.length).toBeGreaterThanOrEqual(3);
      expect(guide.menus.length).toBeGreaterThanOrEqual(3);
      expect(guide.canDo.length).toBeGreaterThanOrEqual(3);
      expect(guide.cannotDo.length).toBeGreaterThanOrEqual(1);
      expect(guide.faqs.length).toBeGreaterThanOrEqual(1);

      headlines.add(guide.headline);
      missions.add(guide.mission);
      menuSets.add(
        guide.menus
          .map((m) => m.tabId)
          .sort()
          .join(','),
      );
    }

    // Every role sees genuinely different content and menu sets
    expect(headlines.size).toBe(ALL_ROLES.length);
    expect(missions.size).toBe(ALL_ROLES.length);
    expect(menuSets.size).toBe(ALL_ROLES.length);
  });

  it('lists ONLY and ALL menus that each main role actually sees in App.tsx', () => {
    for (const role of MAIN_ROLES) {
      const expectedTabs = app.visibleFor(role).filter((id) => id !== 'guide').sort();
      const guideTabs = getRoleGuide(role)
        .menus.map((m) => m.tabId)
        .sort();

      // No duplicates
      expect(new Set(guideTabs).size).toBe(guideTabs.length);
      // Exact 1-to-1 match with App.tsx visibility
      expect(guideTabs).toEqual(expectedTabs);

      // Every step quick-link must also point to a tab visible to that role
      for (const step of getRoleGuide(role).steps) {
        if (step.tabId) {
          expect(expectedTabs).toContain(step.tabId);
        }
      }
    }
  });

  it('prevents privileged menus from appearing in lower-privilege role guides', () => {
    const studentTabs = getRoleGuide('student').menus.map((m) => m.tabId);
    expect(studentTabs).toEqual(['weekly', 'staff', 'privacy', 'install']);
    expect(getRoleGuide('student').menus.find((m) => m.tabId === 'weekly')?.label).toBe('ตารางเรียน');

    const teacherTabs = getRoleGuide('teacher').menus.map((m) => m.tabId);
    expect(teacherTabs).toContain('issues');
    expect(teacherTabs).not.toContain('approvals');
    expect(teacherTabs).not.toContain('import');
    expect(teacherTabs).not.toContain('backup');
    expect(teacherTabs).not.toContain('people-accounts');

    const schedulerTabs = getRoleGuide('scheduler').menus.map((m) => m.tabId);
    expect(schedulerTabs).toContain('approvals');
    expect(schedulerTabs).toContain('subjects');
    expect(schedulerTabs).not.toContain('issues');
    expect(schedulerTabs).not.toContain('import');
    expect(schedulerTabs).not.toContain('backup');
    expect(schedulerTabs).not.toContain('people-accounts');

    const adminTabs = getRoleGuide('admin').menus.map((m) => m.tabId);
    expect(adminTabs).toContain('import');
    expect(adminTabs).toContain('backup');
    expect(adminTabs).toContain('people-accounts');
    expect(adminTabs).toContain('people-log');
    expect(adminTabs).not.toContain('issues');
  });
});
