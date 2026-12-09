import BRAND from './brand';

// Shared avatar color palette + hash — previously duplicated in
// MessagesScreen, ChatScreen, GroupChatScreen and CareCircleScreen.
export const AVATAR_COLORS = [
  BRAND.ACCENT.loopBlue,
  BRAND.GLUCOSE.inRange,
  '#AF7CFF',
  BRAND.GLUCOSE.high,
  '#FF6B9D',
  '#5CC8FF',
];

/** Deterministic color for a person, based on their name. */
export function avatarColorFor(name = '') {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}
