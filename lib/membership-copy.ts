// Shared guest-facing benefits. Event eligibility is still set per event.
export const MEMBER_COPY = {
  explorer: {
    description: 'Explore the virtual venue for free.',
    eventBenefit: 'Buy tickets to events open to Explorer members',
    account: 'Explore the venue, chat with our AI hosts, and buy tickets to events open to Explorer members.',
  },
  regular: {
    description: 'More time with the hosts and entry to eligible events.',
    eventBenefit: 'Eligible confirmed events included',
    memory: '90-day conversation memory',
    account: 'Eligible confirmed events and 90-day conversation memory with our hosts.',
  },
  vip: {
    description: 'Extended host memory and eligible VIP programming.',
    eventBenefit: 'Eligible confirmed VIP events included',
    priority: 'Guest Q&A priority when offered',
    memory: '365-day conversation memory',
    account: 'Eligible confirmed VIP events, guest Q&A priority when offered, and 365-day conversation memory with our hosts.',
  },
} as const
