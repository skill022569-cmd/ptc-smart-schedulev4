import { LEARNING_KIND_TH, type LearningKind } from '@ptc/shared';

/** Card background + border per kind (the badge text carries the meaning too, not only the colour). */
export const KIND_CARD: Record<LearningKind, string> = {
  theory: 'bg-blue-50 border-blue-300',
  practice: 'bg-orange-50 border-orange-300',
  mixed: 'bg-violet-50 border-violet-300',
};

const KIND_BADGE: Record<LearningKind, string> = {
  theory: 'bg-blue-600 text-white',
  practice: 'bg-orange-600 text-white',
  mixed: 'bg-violet-600 text-white',
};

const KIND_HELP: Record<LearningKind, string> = {
  theory: 'เรียนเนื้อหาในห้องเรียน',
  practice: 'ฝึกปฏิบัติ ห้องแล็บ หรือโรงฝึกงาน',
  mixed: 'คาบเดียวกันมีทั้งทฤษฎีและปฏิบัติ',
};

export function KindBadge({ kind }: { kind: LearningKind }) {
  return <span className={`mb-0.5 rounded px-1.5 text-[10px] font-semibold ${KIND_BADGE[kind]}`}>{LEARNING_KIND_TH[kind]}</span>;
}

export function KindLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
      <span className="font-semibold text-slate-700">สีของคาบเรียน:</span>
      {(['theory', 'practice', 'mixed'] as const).map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className={`h-4 w-6 rounded border ${KIND_CARD[k]}`} aria-hidden="true" />
          <KindBadge kind={k} />
          <span>{KIND_HELP[k]}</span>
        </span>
      ))}
    </div>
  );
}
