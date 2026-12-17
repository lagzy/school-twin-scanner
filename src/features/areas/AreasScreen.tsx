import { useMemo, useState } from 'react';
import { AreaPicker } from '../../components/AreaPicker';
import { useApp, useLive } from '../../components/app';
import { Icon } from '../../components/icons';
import { navigate } from '../../components/router';
import { Field, Notice, Screen, Sheet, StatusChip, useErrorText } from '../../components/ui';
import { areaRows } from '../../lib/areaTree';
import { addArea, listAreas, photoCountsByArea } from '../../lib/db';
import { ROOT_AREA_IDS, type AreaKind } from '../../lib/types';

/** Kinds offered when the user adds an area. `site` is reserved for the structural nodes. */
export const USER_KINDS: readonly AreaKind[] = [
  'building',
  'floor',
  'room',
  'hallway',
  'staircase',
  'outdoor',
  'roof',
  'custom',
];

export function AddAreaSheet({ parentId, onClose }: { parentId: string; onClose: () => void }) {
  const { t } = useApp();
  const errorText = useErrorText();
  const [name, setName] = useState('');
  const [parent, setParent] = useState(parentId);
  const [kind, setKind] = useState<AreaKind>('room');
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    try {
      const area = await addArea({ name, parentId: parent, kind });
      onClose();
      navigate(`/areas/${encodeURIComponent(area.id)}`);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Sheet title={t('areas.add')} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label={t('areas.name')}>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="area-name"
            placeholder={t('areas.namePlaceholder')}
            maxLength={80}
            required
          />
        </Field>
        <Field label={t('areas.kind')}>
          <select value={kind} onChange={(e) => setKind(e.target.value as AreaKind)} data-testid="area-kind">
            {USER_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kind.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        <div className="field">
          <span className="field-label">{t('areas.parent')}</span>
          <AreaPicker value={parent} onChange={setParent} testId="area-parent" allowRoots />
        </div>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <button type="submit" className="btn primary" data-testid="area-save" disabled={name.trim() === ''}>
          {t('common.save')}
        </button>
      </form>
    </Sheet>
  );
}

export function AreasScreen() {
  const { t, areaName } = useApp();
  const areas = useLive(listAreas);
  const counts = useLive(photoCountsByArea);
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => areaRows(areas ?? []), [areas]);

  return (
    <Screen
      title={t('tab.areas')}
      action={
        <button
          type="button"
          className="icon-btn"
          aria-label={t('areas.add')}
          data-testid="area-add"
          onClick={() => setAdding(true)}
        >
          <Icon name="plus" />
        </button>
      }
    >
      <ul className="list card flush" data-testid="area-list">
        {rows.map(({ area, depth }) => {
          const root = ROOT_AREA_IDS.includes(area.id);
          if (area.id === 'school') return null;
          if (root) {
            return (
              <li key={area.id} className="list-heading">
                {areaName(area)}
              </li>
            );
          }
          const n = counts?.[area.id] ?? 0;
          return (
            <li key={area.id}>
              <a
                className="row"
                href={`#/areas/${encodeURIComponent(area.id)}`}
                style={{ paddingLeft: 14 + Math.max(0, depth - 2) * 18 }}
                data-testid={`area-row-${area.id}`}
              >
                <span className="row-main">
                  {areaName(area)}
                  <small>
                    {t(`kind.${area.kind}`)} · {t('common.photoCount', { n })}
                  </small>
                </span>
                <StatusChip status={area.status} />
              </a>
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn" onClick={() => setAdding(true)}>
        <Icon name="plus" size={20} /> {t('areas.add')}
      </button>
      {adding ? <AddAreaSheet parentId="interior" onClose={() => setAdding(false)} /> : null}
    </Screen>
  );
}
