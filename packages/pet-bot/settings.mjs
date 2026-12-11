export const PET_BOT_DEFAULTS = Object.freeze({
  petBotEnabled: false,
  petVisible: true,
  petScale: 1,
  petWorkspaceDir: '',
  petModel: 'flash',
  petNotifyMode: 'card',
  petQuietFrom: '23:00',
  petQuietTo: '08:00',
  petMaxProactivePerDay: 8,
  petAllowAllOps: true
});

export const PET_BOT_KEYS = Object.freeze(Object.keys(PET_BOT_DEFAULTS));
