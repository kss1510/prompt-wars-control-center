import React from 'react';
import { platformOptions, isRoundClosed } from '../lib/rules';
import { useDeadlineTick } from '../lib/clock';

/** Platform picker for one team-round. Shows used platforms disabled with the round they were used in. */
export function PlatformPicker({ ctx, teamId, roundId, compact }) {
  const { d, api, act, saving, isHost } = ctx;
  const round = ctx.roundRow(roundId);
  const now = useDeadlineTick(round ? [round] : []);
  const { options, current, message } = platformOptions(d.platforms, d.selections, teamId, roundId);
  const active = d.submissions.some(s => s.team_id === teamId && s.round_id === roundId && s.status !== 'Rejected');
  const locked = isRoundClosed(round, now) || active;
  if (isHost && teamId !== ctx.myTeamId) {
    return (
      <label className="field">
        <span>AI platform for Round {roundId} (host)</span>
        <select
          aria-label={`AI platform for Round ${roundId}`}
          value={current ?? ''}
          disabled={saving}
          onChange={e => {
            const reason = e.target.value && window.prompt('Reason for setting this team’s AI platform (recorded in the audit log):', 'Declared by the team to the host');
            if (reason) act(() => api.hostSetPlatform(teamId, roundId, Number(e.target.value), reason), 'AI platform recorded.');
          }}
        >
          <option value="">Not declared</option>
          {options.map(o => (
            <option key={o.id} value={o.id} disabled={o.usedIn !== null}>
              {o.name}{o.usedIn !== null ? ` — used in Round ${o.usedIn}` : ''}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <div className={`platform-picker ${compact ? 'compact' : ''}`}>
      <label className="field">
        <span>AI platform for Round {roundId}</span>
        <select
          aria-label={`AI platform for Round ${roundId}`}
          value={current ?? ''}
          disabled={saving || locked}
          onChange={e => e.target.value && act(() => api.selectPlatform(roundId, Number(e.target.value)), `AI platform saved for Round ${roundId}.`)}
        >
          <option value="">{current ? '' : 'Choose the AI platform you will use…'}</option>
          {options.map(o => (
            <option key={o.id} value={o.id} disabled={o.usedIn !== null || !o.is_active}>
              {o.name}{o.usedIn !== null ? ` — used in Round ${o.usedIn}` : ''}{!o.is_active ? ' (no longer approved)' : ''}
            </option>
          ))}
        </select>
      </label>
      {locked && current && <small className="hint">{active ? 'Locked: your team has submitted this round. A host can correct it if needed.' : 'Locked: this round is closed.'}</small>}
      {!locked && message && <small className="hint warn-text">{message}</small>}
    </div>
  );
}
