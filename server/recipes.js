// Starting points for common automations. The copy is placeholder text on purpose: replace it with your own words.
const email = (name, subject, lines, button) => ({
  type: 'email', name, subject, preheader: '', mode: 'blocks',
  blocks: [
    { type: 'text', text: lines.join('\n\n') },
    ...(button ? [{ type: 'button', label: button, url: '{{ brand.website }}', align: 'left' }] : []),
  ],
});
const wait = (amount, unit = 'days') => ({ type: 'delay', amount, unit });

export const RECIPES = [
  {
    key: 'welcome', name: 'Welcome series', about: 'Three emails after someone joins a list: right away, day 3, day 5.',
    build: () => ({
      name: 'Welcome series', kind: 'marketing', trigger: { type: 'list_join', list_id: 0 }, reentry: 'once',
      steps: [
        email('Welcome', 'Welcome to {{ brand.name }}', ['Hi {{ first_name|default:"there" }},', '[Write your welcome note here.]'], 'Visit the site'),
        wait(3), email('What to expect', '[Subject for email 2]', ['[Tell them what they will get from you and how often.]']),
        wait(2), email('Answer the big question', '[Subject for email 3]', ['[Answer the question people ask most before buying.]'], 'Take a look'),
      ],
    }),
  },
  {
    key: 'after-event', name: 'Follow up after an event', about: 'One email an hour after something happens, such as an order shipping.',
    build: () => ({
      name: 'Follow up after an event', kind: 'transactional', trigger: { type: 'event', event: '' }, reentry: 'always',
      steps: [wait(1, 'hours'), email('Follow up', '[Subject]', ['Hi {{ first_name|default:"there" }},', '[Say what just happened and what comes next.]'])],
    }),
  },
  {
    key: 'abandoned', name: 'Abandoned checkout', about: 'Two reminders after "Started Checkout", stopped the moment they order.',
    build: () => ({
      name: 'Abandoned checkout', kind: 'marketing', trigger: { type: 'event', event: 'Started Checkout' }, reentry: 'one_at_a_time', exit_event: 'Placed Order',
      steps: [
        wait(1, 'hours'), email('Reminder 1', 'Still thinking it over?', ['Hi {{ first_name|default:"there" }},', '[Remind them what they were about to get.]'], 'Finish checking out'),
        wait(1), email('Reminder 2', '[Subject for the last reminder]', ['[One more reason to finish, or an answer to the usual hesitation.]'], 'Finish checking out'),
      ],
    }),
  },
  {
    key: 'winback', name: 'Win-back', about: 'One email to people who cancelled, a week later.',
    build: () => ({
      name: 'Win-back', kind: 'marketing', trigger: { type: 'event', event: 'Cancelled Subscription' }, reentry: 'once',
      steps: [wait(7), email('Come back', '[Subject]', ['Hi {{ first_name|default:"there" }},', '[Say what has changed since they left.]'], 'Come back')],
    }),
  },
  { key: 'blank', name: 'Start from scratch', about: 'An empty automation.', build: () => ({ name: 'New automation', kind: 'marketing', trigger: {}, reentry: 'once', steps: [] }) },
];
