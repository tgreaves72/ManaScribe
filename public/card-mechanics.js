(function(root) {
  const entries = {
    draw: ["Draw", "Drawing moves cards from your library into your hand. This role also includes card access; exile-and-play effects do not count as drawing."],
    removal: ["Removal", "Cards that answer opposing permanents or spells, such as destroying, exiling, bouncing or countering them."],
    ramp: ["Ramp", "Effects that increase available mana, often through extra lands, mana-producing permanents or Treasure."],
    wipe: ["Board Wipe", "An effect that removes many permanents at once, rather than answering only one threat."],
    protection: ["Protection", "This deck role helps keep key cards safe. The protection keyword specifically restricts damage, attachment, blocking and targeting from its stated quality."],
    recursion: ["Recursion", "Effects that return cards from your graveyard or let you use them there again."],
    finisher: ["Finisher", "A card or effect that helps close out the game. This label does not certify a winning combo."],
    token: ["Tokens", "Effects that create tokens or reward them. A token represents a game object without being a card."],
    sacrifice: ["Sacrifice", "Put a permanent you control into its owner's graveyard when instructed. Sacrificing is not destroying; indestructible does not prevent it."],
    counters: ["Counters", "Markers such as +1/+1 counters track changes on objects. These are different from countering a spell."],
    equipment: ["Equipment", "Artifacts that attach to creatures and grant benefits. Equip normally targets a creature you control at sorcery timing."],
    combat: ["Combat", "Effects that support attacking, blocking or combat damage."],
    evasion: ["Evasion", "Abilities that make a creature harder to block, such as flying, menace or being unblockable."],
    ninja: ["Ninjas", "Ninjutsu exchanges an unblocked attacker for the Ninja, tapped and attacking. Commander ninjutsu can also work from the command zone."],
    land: ["Lands", "The mana-base role. Many lands produce mana, while some provide other abilities instead."],
    creature: ["Creatures", "Permanents that can attack and block when the rules allow, and often provide additional abilities."],
    commander: ["Commander", "Your designated eligible commander starts in the command zone and helps determine your deck's color identity."]
  };
  const definitions = Object.freeze(Object.fromEntries(Object.entries(entries).map(([key, [label, text]]) => [key, Object.freeze({ label, text })])));
  function buttons(roles = []) {
    return [...new Set(roles)].filter(role => Object.hasOwn(definitions, role)).map(role => `<button type="button" class="mechanic-tag" data-mechanic="${role}" aria-controls="mechanicPopover" aria-expanded="false">${definitions[role].label}</button>`).join("");
  }
  function get(role) { return Object.hasOwn(definitions, role) ? definitions[role] : null; }
  const api = { buttons, get };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ManaScribeMechanics = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
