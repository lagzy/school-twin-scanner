import { useMemo, useState } from 'react';
import { areaRows } from '../lib/areaTree';
import { listAreas } from '../lib/db';
import { ROOT_AREA_IDS } from '../lib/types';
import { useApp, useLive } from './app';
import { Icon } from './icons';
import { Sheet, StatusChip } from './ui';

/**
 * Button showing the chosen area; opens the whole tree as a sheet with large rows.
 * The structural nodes (School, Exterior, Interior) are shown as headings unless
 * `allowRoots` is set, which the "add area" form uses to pick a parent.
 */
export function AreaPicker({
  value,
  onChange,
  testId,
  placeholder,
  allowRoots = false,
  big = false,
}: {
  value: string | null;
  onChange: (areaId: string) => void;
  testId: string;
  placeholder?: string;
  allowRoots?: boolean;
  big?: boolean;
}) {
  const { t, areaName } = useApp();
  const [open, setOpen] = useState(false);
  const areas = useLive(listAreas);
  const rows = useMemo(() => areaRows(areas ?? []), [areas]);
  const current = areas?.find((a) => a.id === value);
  const parent = current ? areas?.find((a) => a.id === current.parentId) : undefined;

  return (
    <>
      <button
        type="button"
        className={big ? 'picker big' : 'picker'}
        data-testid={testId}
        onClick={() => setOpen(true)}
      >
        <span className="picker-text">
          {current ? (
            <>
              {parent ? <small>{areaName(parent)}</small> : null}
              <strong>{areaName(current)}</strong>
            </>
          ) : (
            <span className="muted">{placeholder ?? t('areas.choose')}</span>
          )}
        </span>
        <Icon name="chevron" />
      </button>
      {open ? (
        <Sheet title={t('areas.choose')} onClose={() => setOpen(false)}>
          <ul className="list">
            {rows.map(({ area, depth }) => {
              const heading = ROOT_AREA_IDS.includes(area.id) && !allowRoots;
              if (heading) {
                return area.id === 'school' ? null : (
                  <li key={area.id} className="list-heading">
                    {areaName(area)}
                  </li>
                );
              }
              return (
                <li key={area.id}>
                  <button
                    type="button"
                    className={area.id === value ? 'row selected' : 'row'}
                    style={{ paddingLeft: 12 + Math.max(0, depth - (allowRoots ? 0 : 2)) * 18 }}
                    data-testid={`${testId}-opt-${area.id}`}
                    onClick={() => {
                      onChange(area.id);
                      setOpen(false);
                    }}
                  >
                    <span className="row-main">{areaName(area)}</span>
                    {allowRoots ? null : <StatusChip status={area.status} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </Sheet>
      ) : null}
    </>
  );
}
