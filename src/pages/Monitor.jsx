import React, { useMemo, useState } from 'react';
import { ROUNDS } from '../data';
import { isRoundAccepting } from '../lib/rules';
import { useDeadlineTick } from '../lib/clock';
import { Empty, Field, Modal, PageHead, fmtDate } from '../components/ui';
import { Flag, Trash } from '@phosphor-icons/react';

/** Clean volunteer & staff monitor: all teams in one place; click any team to count a violation. */
export function MonitorPage({ ctx }) {
  const { d, api, act, saving, isHost } = ctx;
  const [search, setSearch] = useState('');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState(null);

  const now = useDeadlineTick(d.rounds);
  const openRound = useMemo(() => (d.rounds || []).find(r => isRoundAccepting(r, now)), [d.rounds, now]);
  const flags = d.teamFlags || [];
  const selectionByTeam = useMemo(() => {
    const map = new Map();
    if (!openRound) return map;
    for (const s of d.selections) if (s.round_id === openRound.id) map.set(s.team_id, s);
    return map;
  }, [d.selections, openRound]);

  const counts = useMemo(() => {
    const map = new Map();
    for (const f of flags) map.set(f.team_id, (map.get(f.team_id) || 0) + 1);
    return map;
  }, [flags]);

  const visibleTeams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return d.teams.filter(t => {
      if (onlyFlagged && !counts.get(t.id)) return false;
      if (!q) return true;
      return `${t.name} ${(t.member_names || []).join(' ')}`.toLowerCase().includes(q);
    });
  }, [d.teams, search, onlyFlagged, counts]);

  const selectedTeam = d.teams.find(t => t.id === selectedTeamId) || null;
  const flaggedTeams = useMemo(() => d.teams.filter(t => counts.get(t.id) > 0).length, [d.teams, counts]);

  return (
    <>
      <PageHead
        eyebrow="Live monitoring"
        title="Team monitor"
        desc="Click any team to count a violation and note the reason."
      />

      <section className="panel">
        <div className="filters">
          <input
            aria-label="Search monitored teams"
            placeholder="Search team or member…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <select
            aria-label="Filter monitored teams"
            value={onlyFlagged ? 'flagged' : 'all'}
            onChange={e => setOnlyFlagged(e.target.value === 'flagged')}
          >
            <option value="all">All teams ({d.teams.length})</option>
            <option value="flagged">With violations ({flaggedTeams})</option>
          </select>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Team</th>
                {openRound && <th>R{openRound.id} AI platform</th>}
                <th>Violations</th>
              </tr>
            </thead>
            <tbody>
              {visibleTeams.map(team => {
                const count = counts.get(team.id) || 0;
                const sel = openRound ? selectionByTeam.get(team.id) || null : null;
                return (
                  <tr
                    key={team.id}
                    data-testid={`monitor-${team.name}`}
                    onClick={() => setSelectedTeamId(team.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        onClick={e => { e.stopPropagation(); setSelectedTeamId(team.id); }}
                      >
                        <b className="team-name-ellipsis" title={team.name}>{team.name}</b>
                      </button>
                      <small className="muted">{(team.member_names || []).length} member{(team.member_names || []).length === 1 ? '' : 's'}</small>
                    </td>
                    {openRound && (
                      <td>
                        <span className={sel ? '' : 'warn-text'}>
                          {sel ? ctx.platformName(sel.platform_id) : 'Not declared'}
                        </span>
                      </td>
                    )}
                    <td>
                      <span className={`tag ${count > 0 ? 'warn' : ''}`}>
                        {count} {count === 1 ? 'violation' : 'violations'}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {!visibleTeams.length && (
                <tr>
                  <td colSpan={openRound ? 3 : 2}>
                    <Empty text={d.teams.length ? 'No teams match your filter.' : 'No teams registered yet.'} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedTeam && (
        <TeamFlagModal
          ctx={ctx}
          team={selectedTeam}
          teamFlags={flags.filter(f => f.team_id === selectedTeam.id)}
          defaultRoundId={openRound ? String(openRound.id) : ''}
          isHost={isHost}
          saving={saving}
          onFlag={(rid, reason) => act(() => api.flagTeam(selectedTeam.id, rid ? Number(rid) : null, reason), `Violation logged for ${selectedTeam.name}.`)}
          onRemove={flagId => act(() => api.removeTeamFlag(flagId), 'Violation removed.')}
          close={() => setSelectedTeamId(null)}
        />
      )}
    </>
  );
}

function TeamFlagModal({ ctx, team, teamFlags, defaultRoundId, isHost, saving, onFlag, onRemove, close }) {
  const { d } = ctx;
  const [roundId, setRoundId] = useState(defaultRoundId);
  const [reason, setReason] = useState('');
  const count = teamFlags.length;

  async function submit(e) {
    e.preventDefault();
    if (saving || reason.trim().length < 3) return;
    const ok = await onFlag(roundId, reason);
    if (ok) setReason('');
  }

  return (
    <Modal title={team.name} close={close}>
      <p className="muted">
        {(team.member_names || []).length ? (team.member_names || []).join(', ') : 'No members listed'} ·{' '}
        <b>{count} {count === 1 ? 'violation' : 'violations'}</b>
      </p>

      <form onSubmit={submit}>
        <Field label="Round">
          <select value={roundId} disabled={saving} onChange={e => setRoundId(e.target.value)}>
            <option value="">General (no specific round)</option>
            {ROUNDS.map(r => (
              <option key={r.id} value={String(r.id)}>
                Round {r.id} · {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reason">
          <textarea
            rows={3}
            maxLength={500}
            value={reason}
            disabled={saving}
            onChange={e => setReason(e.target.value)}
            placeholder="What happened? e.g. switched to another AI tab, extra prompts, phone open…"
          />
        </Field>
        <div className="modal-actions">
          <button type="submit" className="button danger" disabled={saving || reason.trim().length < 3}>
            <Flag size={14} weight="duotone" /> Count violation (+1)
          </button>
        </div>
      </form>

      {count > 0 && (
        <div className="panel-inset">
          <h4>Logged violations ({count})</h4>
          <ul className="deliverables">
            {teamFlags.map(f => {
              const canRemove = isHost || f.flagged_by === d.profile?.id;
              return (
                <li key={f.id}>
                  <span>
                    <b>{f.round_id ? `R${f.round_id}` : 'General'}:</b> {f.reason}{' '}
                    <small className="muted">({ctx.personName(f.flagged_by)} · {fmtDate(f.created_at)})</small>
                  </span>
                  {canRemove && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="text-button danger"
                        disabled={saving}
                        aria-label={`Remove violation ${f.id}`}
                        onClick={() => onRemove(f.id)}
                      >
                        <Trash size={13} weight="duotone" /> Remove
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Modal>
  );
}
