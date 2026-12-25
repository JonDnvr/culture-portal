import React, { Suspense, lazy } from 'react';
import { Loading } from './ui.jsx';

/**
 * Forms, dialogs and page parts that one screen borrows from another. Each loads
 * when it's first shown, so opening a screen doesn't download the ones it
 * borrows from. Import them from here: a plain import of the screen's file
 * would tie the two together again.
 */
function piece(load, name, fallback = null) {
  const C = lazy(() => load().then((m) => ({ default: m[name] })));
  const Piece = (props) => <Suspense fallback={fallback}><C {...props} /></Suspense>;
  // For a dialog that opens over unsaved work: fetch it ahead, so a release
  // while the screen is open can't fail it.
  Piece.preload = () => { load().catch(() => {}); };
  return Piece;
}

const behavior = () => import('../views/Behavior.jsx');
const cadence = () => import('../views/Cadence.jsx');
const connection = () => import('../views/Connection.jsx');
const rhythms = () => import('../views/Rhythms.jsx');
const teamPage = () => import('../views/TeamPage.jsx');
const trophies = () => import('../views/TrophyWall.jsx');
const value = () => import('../views/Value.jsx');
const wait = <Loading />;

export const BehaviorForm = piece(behavior, 'BehaviorForm');
export const PlacementForm = piece(cadence, 'PlacementForm');
export const RecordIteration = piece(cadence, 'RecordIteration');
export const RitualForm = piece(cadence, 'RitualForm');
export const PostForm = piece(connection, 'PostForm');
export const ShareDialog = piece(connection, 'ShareDialog');
export const ShareRecord = piece(connection, 'ShareRecord');
export const RhythmEmail = piece(rhythms, 'RhythmEmail');
export const RhythmForm = piece(rhythms, 'RhythmForm');
const packages = () => import('../views/Packages.jsx');
export const Packages = piece(packages, 'default');
export const ReadyHome = piece(packages, 'ReadyHome');
export const HeldNote = piece(packages, 'HeldNote');
export const RhythmList = piece(rhythms, 'RhythmList', wait);
export const Rhythms = piece(rhythms, 'default', wait);
export const AddPeople = piece(teamPage, 'AddPeople');
export const TeamEdit = piece(teamPage, 'TeamEdit');
export const TeamPage = piece(teamPage, 'default', wait);
export const AwardBody = piece(trophies, 'AwardBody', wait);
export const AwardEmail = piece(trophies, 'AwardEmail');
export const GiveAward = piece(trophies, 'GiveAward');
export const ValueForm = piece(value, 'ValueForm');
