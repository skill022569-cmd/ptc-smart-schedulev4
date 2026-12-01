import { describe, expect, it } from 'vitest';
import { openPrivate, PrivateDataSchema, sealPrivate } from '../apps/server/src/services/staff-private.service';
import { NewSubjectSchema } from '../apps/server/src/services/subjects.service';
import { maskPhone } from '../apps/server/src/services/pdpa.service';
import { RegisterInput } from '../apps/server/src/services/people.service';

describe('Admin: staff personal data and subjects', () => {
  it('seals personal data so it is unreadable at rest, opens it back, and rejects a tampered record', () => {
    const data = PrivateDataSchema.parse({ phone: '081-234-5678', address: 'โพนทอง ร้อยเอ็ด', birthDate: '1990-05-01' });
    const sealed = sealPrivate(data);
    expect(sealed).not.toContain('081');
    expect(openPrivate(sealed)).toEqual(data);
    const [iv, tag, body] = sealed.split('.');
    const flipped = Buffer.from(body!, 'base64');
    flipped[0] = flipped[0]! ^ 1;
    expect(() => openPrivate([iv, tag, flipped.toString('base64')].join('.'))).toThrow();
  });

  it('accepts a subject with at least one period, group and teacher', () => {
    const ok = { subjectCode: '20000-9999', subjectName: 'วิชาทดลอง', theoryHours: 1, practiceHours: 2, credits: 2, category: 'core', groupIds: ['g1'], staffId: 's1' };
    expect(NewSubjectSchema.safeParse(ok).success).toBe(true);
    expect(NewSubjectSchema.safeParse({ ...ok, theoryHours: 0, practiceHours: 0 }).success).toBe(false);
    expect(NewSubjectSchema.safeParse({ ...ok, groupIds: [] }).success).toBe(false);
  });
  it('masks phone numbers in lists (PDPA data minimisation)', () => {
    expect(maskPhone('081-234-5678')).toBe('081-xxx-5678');
    expect(maskPhone('0812345678')).toBe('081-xxx-5678');
    expect(maskPhone('')).toBe('');
    expect(maskPhone('12')).toBe('xxx');
  });

  it('lets ครู / นักเรียน / ฝ่ายวิชาการ register but never as admin', () => {
    const base = { username: 'Somchai.J', password: 'longenough1', fullName: 'นายสมชาย ใจดี', personCode: 'T001' };
    expect(RegisterInput.parse({ ...base, role: 'teacher' }).username).toBe('somchai.j');
    expect(RegisterInput.safeParse({ ...base, role: 'admin' }).success).toBe(false);
    expect(RegisterInput.safeParse({ ...base, role: 'viewer' }).success).toBe(false);
    expect(RegisterInput.safeParse({ ...base, role: 'student', password: 'short' }).success).toBe(false);
    expect(RegisterInput.safeParse({ ...base, role: 'scheduler', username: 'a b' }).success).toBe(false);
  });
});
