import type { Messages } from '../../index';

export const database: Messages['database'] = {
  views: {
    table: 'Table',
    board: 'Board',
    calendar: 'Calendar',
    timeline: 'Timeline',
  },
  viewsIn: {
    table: 'table',
    board: 'board',
    calendar: 'calendar',
    timeline: 'timeline',
  },
  timeline: {
    start: 'Start',
    end: 'End',
    progress: 'Progress',
    group: 'Group by',
    none: 'None',
    noEnd: 'None (milestones)',
    scale: 'Scale',
    scales: { day: 'Days', week: 'Weeks', month: 'Months' },
    today: 'Today',
    task: 'Task',
    duration: 'Duration',
    days: { one: '{count} d', other: '{count} d' },
    milestone: 'Milestone',
    unscheduled: 'To schedule',
    schedule: 'Schedule {title} on {date}',
    noGroup: 'No value',
    newTask: 'New task',
    untitled: 'Untitled',
    week: 'W{number}',
    needDate:
      'The timeline places rows by a “Date” property (start), and a second one for the end.',
    createDates: 'Create “Start” and “End” properties',
    barLabel: '{title}: from {start} to {end}, {progress}%',
    milestoneLabel: '{title}: milestone on {start}',
    keyboardHint:
      'Arrows: move by one day · Shift + arrows: change the end · Alt + arrows: change the start · Enter: open',
    tasks: { one: '{count} task', other: '{count} tasks' },
  },
};
