import { createContext, useContext } from 'react';

/**
 * The session a list is showing in, while it runs (R11.1): what is picked for
 * today, the issue being worked, who leads, and how to add to it. Null
 * everywhere else, so Pick it shows only in a running ritual.
 *
 * id, lead, running; people (a Set: invited and in the room); pair (the other
 * person, in a one-to-one); picks, pick(id, on); focus { item, step },
 * focusOn(id, step), mayMove, looking, follow(); ensure() (saves the run and
 * gives its id), raise(item), added(item); fromSessions(item), lastAt.
 */
export const SessionRun = createContext(null);
export const useSessionRun = () => useContext(SessionRun);
