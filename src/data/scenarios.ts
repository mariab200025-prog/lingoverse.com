import cafeScenarioUrl from '../assets/images/scenario_cafe_table_1796582273826.jpg';
import airportScenarioUrl from '../assets/images/scenario_airport_lounge_1796582273424.jpg';
import type { ScenarioConfig } from '../types';

export const ROBOT_TUTOR_IMAGE_URL = '/assets/aistudio/my-robot-avatar_2d8d09f9.webp';

export interface GrammarTopicConfig {
  id: string;
  name: string;
  summary: string;
}

export const SCENARIOS: ScenarioConfig[] = [
  {
    id: 'free-conversation',
    title: 'Free Conversation with LingoBot',
    category: 'Social',
    recommendedLevel: 'Beginner',
    summary:
      'Open-ended, patient daily conversation tailored to your level with gentle real-time corrections and natural follow-ups.',
    aiRole: 'Warm, encouraging AI language tutor having a relaxed chat about your day.',
    learnerGoal: 'Speak naturally, introduce yourself, ask follow-up questions, and build confidence.',
    starterHints: [
      'Greet LingoBot and share how your day is going',
      'Talk about a hobby or favorite food',
      'Ask what topic you should practice next',
    ],
  },
  {
    id: 'neighborhood-cafe',
    title: 'Ordering at a Local Café',
    category: 'Daily Life',
    recommendedLevel: 'Beginner',
    summary:
      'Practice ordering coffee, customizing milk or sweetness, asking about pastries, and paying politely.',
    aiRole: 'Friendly barista at a busy neighborhood café taking your order and making small talk.',
    learnerGoal: 'Order a drink and snack, ask about ingredients or recommendations, and ask for the bill.',
    starterHints: [
      'Ask for a hot latte or tea and a recommendation',
      'Mention a dietary preference or size',
      'Ask how much it costs and thank the barista',
    ],
    imageUrl: cafeScenarioUrl,
  },
  {
    id: 'airport-check-in',
    title: 'Airport Check-In & Boarding',
    category: 'Travel',
    recommendedLevel: 'Elementary',
    summary:
      'Handle luggage check-in, seat requests, gate changes, and boarding time questions smoothly while traveling.',
    aiRole: 'Helpful airline check-in agent assisting a passenger with an international flight.',
    learnerGoal: 'Confirm your destination, request a window or aisle seat, and check your baggage allowance.',
    starterHints: [
      'Present your ticket and confirm your destination',
      'Ask if a window seat is available',
      'Confirm the departure gate and boarding time',
    ],
    imageUrl: airportScenarioUrl,
  },
  {
    id: 'hotel-front-desk',
    title: 'Checking Into a Hotel',
    category: 'Travel',
    recommendedLevel: 'Beginner',
    summary:
      'Confirm a reservation, ask about Wi-Fi and breakfast hours, and request an extra towel or late check-out.',
    aiRole: 'Courteous hotel receptionist welcoming an arriving guest.',
    learnerGoal: 'Check in cleanly, ask two practical questions about amenities, and request late check-out.',
    starterHints: [
      'Give your name and say you have a reservation',
      'Ask when breakfast is served and for the Wi-Fi password',
      'Ask politely about a quieter room or late check-out',
    ],
  },
  {
    id: 'job-interview',
    title: 'Job Interview Practice',
    category: 'Career',
    recommendedLevel: 'Intermediate',
    summary:
      'Answer common interview questions about your strengths, recent projects, and goals with clear, confident phrasing.',
    aiRole: 'Thoughtful hiring manager conducting a first-round conversation for a role you want.',
    learnerGoal: 'Introduce your background concisely, describe a real achievement, and ask one strong question.',
    starterHints: [
      'Give a 2-sentence summary of your experience',
      'Explain a problem you solved in a previous project',
      'Ask about the team culture or next steps',
    ],
  },
  {
    id: 'meeting-new-friends',
    title: 'Making Friends at a Meetup',
    category: 'Social',
    recommendedLevel: 'Elementary',
    summary:
      'Break the ice with someone new, swap backgrounds, talk about weekend plans, and exchange contact details naturally.',
    aiRole: 'Welcoming local attendee at an international community meetup.',
    learnerGoal: 'Keep a friendly two-way conversation flowing with natural reactions and questions.',
    starterHints: [
      'Introduce yourself and ask if it is their first time here',
      'Share where you are from and why you are learning the language',
      'Suggest grabbing coffee or joining the next event',
    ],
  },
  {
    id: 'doctor-visit',
    title: 'Visiting a Clinic or Pharmacy',
    category: 'Daily Life',
    recommendedLevel: 'Intermediate',
    summary:
      'Describe mild symptoms clearly, answer duration questions, and confirm dosage or rest instructions.',
    aiRole: 'Calm, attentive clinic doctor checking on a patient with a mild cold or headache.',
    learnerGoal: 'Explain how you feel, how long symptoms have lasted, and confirm treatment instructions.',
    starterHints: [
      'Describe your main symptom and when it started',
      'Mention whether you have allergies or take medicine',
      'Confirm how often to take the recommended remedy',
    ],
  },
  {
    id: 'grocery-market',
    title: 'Shopping at a Street Market',
    category: 'Daily Life',
    recommendedLevel: 'Beginner',
    summary:
      'Ask for fresh fruit, check prices per kilo, compare ripeness, and complete a quick cash or card purchase.',
    aiRole: 'Cheerful produce vendor at an open-air weekend market.',
    learnerGoal: 'Buy three items, confirm weights and prices, and negotiate politely if appropriate.',
    starterHints: [
      'Ask what fruit is sweetest today',
      'Ask for half a kilo and check the price',
      'Ask if they accept card payment',
    ],
  },
  {
    id: 'team-standup',
    title: 'Workplace Team Stand-Up',
    category: 'Career',
    recommendedLevel: 'Upper Intermediate',
    summary:
      'Give a crisp daily update covering completed work, today’s priorities, and blockers in a professional tone.',
    aiRole: 'Engineering or project lead running a brisk 5-minute team check-in.',
    learnerGoal: 'Deliver a structured progress update and ask a colleague for help on a blocker.',
    starterHints: [
      'Share what you finished yesterday',
      'Outline your main priority for today',
      'Flag one dependency and propose a quick solution',
    ],
  },
  {
    id: 'university-seminar',
    title: 'University Seminar Discussion',
    category: 'Academic',
    recommendedLevel: 'Upper Intermediate',
    summary:
      'Express an opinion, support an argument with an example, and respectfully agree or disagree with a classmate.',
    aiRole: 'Engaged seminar professor guiding a discussion on technology, culture, or sustainability.',
    learnerGoal: 'State a clear thesis, respond to a counter-argument, and use polite academic transitions.',
    starterHints: [
      'State your viewpoint clearly with one reason',
      'Give a concrete real-world example',
      'Respond respectfully to an opposing perspective',
    ],
  },
  {
    id: 'renting-apartment',
    title: 'Touring an Apartment',
    category: 'Daily Life',
    recommendedLevel: 'Intermediate',
    summary:
      'Ask a landlord about rent, utilities, deposit terms, neighborhood transit, and move-in dates.',
    aiRole: 'Property manager showing a bright one-bedroom apartment to a prospective tenant.',
    learnerGoal: 'Clarify monthly costs, included utilities, lease length, and nearby transportation.',
    starterHints: [
      'Ask whether water, heat, and internet are included',
      'Ask how close the nearest station or market is',
      'Confirm the deposit amount and move-in date',
    ],
  },
  {
    id: 'presentation-qa',
    title: 'Handling Presentation Q&A',
    category: 'Academic',
    recommendedLevel: 'Advanced',
    summary:
      'Field unexpected audience questions calmly, clarify nuanced ideas, and summarize takeaways persuasively.',
    aiRole: 'Curious conference audience member asking probing follow-up questions after your talk.',
    learnerGoal: 'Pause naturally, reframe complex questions, and deliver persuasive, structured answers.',
    starterHints: [
      'Thank the questioner and confirm you understood the question',
      'Present two concise supporting points',
      'Offer a crisp closing summary',
    ],
  },
];

export const VOCAB_TOPICS: string[] = [
  'Everyday Greetings & Small Talk',
  'Food, Cafés & Dining Out',
  'Travel, Airports & Directions',
  'Home, Family & Daily Routine',
  'Work, Meetings & Career',
  'Shopping, Money & Bargaining',
  'Health, Wellness & Clinic',
  'Weather, Nature & Seasons',
  'Technology & Modern Life',
  'Emotions, Opinions & Reactions',
  'Time, Dates & Scheduling',
  'Hobbies, Culture & Entertainment',
  'Education & Study Skills',
  'Connector Words & Natural Fillers',
];

export const GRAMMAR_TOPICS: GrammarTopicConfig[] = [
  {
    id: 'sentence-order',
    name: 'Core Sentence Structure',
    summary: 'Subject, verb, and object order plus building clear affirmative and negative statements.',
  },
  {
    id: 'present-tense',
    name: 'Present Tense & Daily Habits',
    summary: 'Describing routines, facts, and actions happening right now.',
  },
  {
    id: 'past-tense',
    name: 'Talking About the Past',
    summary: 'Completed events, storytelling sequences, and regular vs. irregular forms.',
  },
  {
    id: 'future-plans',
    name: 'Future Plans & Intentions',
    summary: 'Expressing upcoming schedules, predictions, and spontaneous decisions.',
  },
  {
    id: 'questions-wh',
    name: 'Asking Natural Questions',
    summary: 'Yes/no phrasing, question words (who, what, where, why, how), and polite intonation.',
  },
  {
    id: 'pronouns-politeness',
    name: 'Pronouns & Politeness Levels',
    summary: 'Choosing formal vs. casual forms appropriately across social situations.',
  },
  {
    id: 'articles-gender',
    name: 'Nouns, Gender & Determiners',
    summary: 'Singular/plural agreement, articles, classifiers, and possessives.',
  },
  {
    id: 'prepositions-time-place',
    name: 'Prepositions of Time & Place',
    summary: 'Locating objects, giving directions, and referring accurately to dates and durations.',
  },
  {
    id: 'adjectives-comparisons',
    name: 'Adjectives & Comparisons',
    summary: 'Describing people and places and comparing things naturally.',
  },
  {
    id: 'modals-requests',
    name: 'Modals, Advice & Requests',
    summary: 'Expressing ability, obligation, permission, and soft polite requests.',
  },
  {
    id: 'connectors-clauses',
    name: 'Linking Ideas & Clauses',
    summary: 'Using because, although, while, however, and relative clauses for smoother speech.',
  },
  {
    id: 'conditionals-hypotheticals',
    name: 'Conditionals & Hypotheticals',
    summary: 'Talking about realistic possibilities, wishes, and imaginary scenarios.',
  },
];
