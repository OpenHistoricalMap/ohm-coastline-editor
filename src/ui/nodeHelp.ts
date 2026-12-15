/** What to do when two ways arrive at (or leave) the same node at the same time. */
export function clashHelp(role: 'arrives' | 'leaves'): string {
  const verb = role === 'arrives' ? 'arrive at' : 'leave'
  return `Red: these ways ${verb} this node at the same time. Make the end_date of the old one equal to the start_date of the new one (end_date is the first day it is gone), or reverse the one that goes the wrong way.`
}
