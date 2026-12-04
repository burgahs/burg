import heroShinobiImg from '@/src/assets/images/hero_shinobi_eclipse_1794757548153.jpg';
import posterPirateImg from '@/src/assets/images/poster_pirate_voyage_1794757550020.jpg';
import posterBladeImg from '@/src/assets/images/poster_blade_lantern_1794757549760.jpg';
import posterTitanImg from '@/src/assets/images/poster_titan_wall_1794757549632.jpg';
import posterShrineImg from '@/src/assets/images/poster_cursed_shrine_1794757550959.jpg';
import posterStrikerImg from '@/src/assets/images/poster_striker_stadium_1794757550758.jpg';
import type { ContinueWatchingItem, MediaTitle, ViewerProfile } from '@/src/types';

function makeEpisodes(
  titleId: string,
  seasons: number,
  perSeason: number,
  durationMinutes: number,
  thumbnail: string,
  titles: string[],
  synopses: string[]
) {
  const episodes = [];
  for (let s = 1; s <= seasons; s++) {
    for (let e = 1; e <= perSeason; e++) {
      const idx = ((s - 1) * perSeason + (e - 1)) % titles.length;
      episodes.push({
        id: `${titleId}-s${s}-e${e}`,
        season: s,
        number: e,
        title: titles[idx],
        durationMinutes,
        synopsis: synopses[idx % synopses.length],
        thumbnail,
        fileSizeMb: durationMinutes * 14,
      });
    }
  }
  return episodes;
}

export const CATALOG: MediaTitle[] = [
  // SERIES
  {
    id: 'naruto-shippuden',
    title: 'Naruto Shippuden',
    category: 'Series',
    rating: '8.5',
    year: 2007,
    seasonsCount: 21,
    episodesCount: 500,
    genres: ['Action', 'Fiction', 'Martial Arts'],
    synopsis:
      'Returning to Konohagakure after years of rigorous training, Naruto Uzumaki faces an ascendant Akatsuki threat while fighting to bring his rival home and protect the ninja world.',
    poster: posterBladeImg,
    backdrop: heroShinobiImg,
    section: 'hero',
    episodes: makeEpisodes(
      'naruto-shippuden',
      3,
      4,
      24,
      heroShinobiImg,
      [
        'Homecoming Under Lantern Skies',
        'The Akatsuki Makes Its Move',
        'Shadow Over the Sand Village',
        'Bonds Forged in Flame',
      ],
      [
        'Naruto returns to the Hidden Leaf with sharpened instincts as new covert threats emerge across the borders.',
        'An urgent distress hawk arrives at dawn, sending Team 7 into the desert dunes on a high-stakes rescue mission.',
        'Old allies confront impossible odds when twin cloaked figures breach the outer fortress gates.',
        'Through smoke and ember, an unbreakable promise sets the stage for the next chapter of the shinobi alliance.',
      ]
    ),
  },
  {
    id: 'one-piece',
    title: 'One Piece',
    category: 'Series',
    rating: '8.1',
    year: 1999,
    seasonsCount: 20,
    episodesCount: 1100,
    genres: ['Adventure', 'Comedy', 'Fantasy'],
    synopsis:
      'Follows the high-seas voyages of Monkey D. Luffy and the Straw Hat crew as they navigate uncharted waters in pursuit of the legendary treasure left behind by Gold Roger.',
    poster: posterPirateImg,
    backdrop: posterPirateImg,
    section: 'trending',
    episodes: makeEpisodes(
      'one-piece',
      3,
      4,
      24,
      posterPirateImg,
      [
        'Charting the Grand Line',
        'Storm Over Twin Capes',
        'The Barrel Pact at Dusk',
        'Bells of the Golden Horizon',
      ],
      [
        'With a newly patched sail and an unlikely navigator at the helm, the crew enters the treacherous current.',
        'A colossal silhouette rises through the sea fog as cannon fire echoes across the twilight reef.',
        'Under a bruised amber sky, every member swears their dream before crossing into uncharted territory.',
        'An ancient maritime chart reveals a forgotten island suspended above the clouds.',
      ]
    ),
  },
  {
    id: 'demon-slayer',
    title: 'Demon Slayer',
    category: 'Series',
    rating: '8.7',
    year: 2019,
    seasonsCount: 4,
    episodesCount: 55,
    genres: ['Action', 'Dark Fantasy', 'Supernatural'],
    synopsis:
      'After tragedy strikes his mountain home, young Tanjiro Kamado joins the Demon Slayer Corps, mastering blade forms of water and flame to restore his sister’s humanity.',
    poster: posterBladeImg,
    backdrop: posterBladeImg,
    section: 'trending',
    episodes: makeEpisodes(
      'demon-slayer',
      2,
      5,
      24,
      posterBladeImg,
      [
        'Cruelty of the Winter Mist',
        'Lanterns in the Bamboo Grove',
        'Final Selection Nightfall',
        'Crimson Edge of Dawn',
      ],
      [
        'Snow blankets the mountain trail as Tanjiro races toward the town with his sister clinging to warmth.',
        'Beneath swaying paper lanterns, a master swordsman tests Tanjiro’s breathing rhythm until midnight.',
        'Seven nights inside a wisteria-ringed forest decide who earns the right to forge a Nichirin blade.',
        'Sparks scatter across dark timber when a demon of the Twelve Moons reveals its blood art.',
      ]
    ),
  },
  {
    id: 'naruto',
    title: 'Naruto',
    category: 'Series',
    rating: '8.5',
    year: 2002,
    seasonsCount: 5,
    episodesCount: 220,
    genres: ['Action', 'Adventure', 'Shonen'],
    synopsis:
      'A spirited young outcast with a sealed fox spirit inside him trains relentlessly alongside Squad 7 to earn the respect of his village and claim the title of Hokage.',
    poster: heroShinobiImg,
    backdrop: heroShinobiImg,
    section: 'trending',
    episodes: makeEpisodes(
      'naruto',
      2,
      4,
      23,
      heroShinobiImg,
      [
        'Enter the Number One Knucklehead',
        'Bridge of Mist and Courage',
        'The Chunin Forest Trial',
        'Clash at the Final Valley',
      ],
      [
        'A forbidden scroll and a midnight confrontation force Naruto to prove his resolve for the very first time.',
        'Squad 7 escorts a bridge builder through heavy fog where a silent assassin waits with a massive blade.',
        'Dozens of rival squads race through the Forest of Death to claim twin heaven-and-earth scrolls.',
        'At the edge of twin roaring waterfalls, two brothers-in-arms settle a conflict years in the making.',
      ]
    ),
  },
  {
    id: 'attack-on-titan',
    title: 'Attack on Titan',
    category: 'Series',
    rating: '9.0',
    year: 2013,
    seasonsCount: 4,
    episodesCount: 89,
    genres: ['Action', 'Drama', 'Dark Fantasy'],
    synopsis:
      'Behind three colossal stone walls, humanity’s last defenders join the Survey Corps to uncover the buried truth of the Titans and reclaim the world beyond the gates.',
    poster: posterTitanImg,
    backdrop: posterTitanImg,
    section: 'trending',
    episodes: makeEpisodes(
      'attack-on-titan',
      3,
      4,
      24,
      posterTitanImg,
      [
        'To You, Two Thousand Years Later',
        'The Fall of Wall Maria',
        'Roar Across the Courtyard',
        'Beyond the Outer Horizon',
      ],
      [
        'An ominous shadow looms higher than the outer bastion, shattering a century of fragile peace.',
        'Refugees stream inward as the armored breach forces the Garrison into an impossible rear-guard stand.',
        'Inside the cadet training grounds, recruits master omni-directional gear before their first expedition.',
        'With storm clouds parting over the stone battlements, the Survey Corps rides out toward the unknown.',
      ]
    ),
  },
  {
    id: 'jujutsu-kaisen',
    title: 'Jujutsu Kaisen',
    category: 'Series',
    rating: '8.8',
    year: 2020,
    seasonsCount: 2,
    episodesCount: 47,
    genres: ['Supernatural', 'Action', 'Horror'],
    synopsis:
      'Swallowing a cursed talisman to save his friends, high schooler Yuji Itadori enters Tokyo Jujutsu High to hunt down ancient curses alongside sorcerer Satoru Gojo.',
    poster: posterShrineImg,
    backdrop: posterShrineImg,
    section: 'top-picks',
    episodes: makeEpisodes(
      'jujutsu-kaisen',
      2,
      4,
      24,
      posterShrineImg,
      [
        'Ryomen Sukuna Awakens',
        'Shrine of the Forgotten Seal',
        'Domain of Shifting Shadows',
        'Shibuya Midnight Curtain',
      ],
      [
        'A midnight break-in at school unleashes a swarm of curses and forces Yuji into an irreversible pact.',
        'First-year sorcerers investigate an abandoned mountain torii where spiritual energy warps time itself.',
        'Inside an incomplete domain expansion, Megumi pushes his shikigami summons past every limit.',
        'A veil descends over the city streets as ancient sorcerers and special-grade curses collide.',
      ]
    ),
  },
  {
    id: 'blue-lock',
    title: 'Blue Lock',
    category: 'Series',
    rating: '8.2',
    year: 2022,
    seasonsCount: 2,
    episodesCount: 38,
    genres: ['Sports', 'Thriller', 'Drama'],
    synopsis:
      'Three hundred promising young strikers are locked inside a ruthless training facility where only one egoist forward will emerge to lead Japan onto the world stage.',
    poster: posterStrikerImg,
    backdrop: posterStrikerImg,
    section: 'top-picks',
    episodes: makeEpisodes(
      'blue-lock',
      2,
      4,
      24,
      posterStrikerImg,
      [
        'Dreamers at the Floodlit Pitch',
        'The Monster Within Building Z',
        'Zero-Second Direct Shot',
        'Rain Under the Stadium Lights',
      ],
      [
        'An eccentric coach gathers 300 forwards for an elimination game with national team careers on the line.',
        'In a chaotic tag match, Yoichi Isagi discovers the terrifying thrill of reading the field one step ahead.',
        'Facing an undefeated wing-back, Team Z reorganizes into an aggressive counter-attacking formation.',
        'With thirty seconds left on the clock and rain pouring down, one strike splits the defense.',
      ]
    ),
  },
  {
    id: 'haikyu',
    title: 'Haikyu!!',
    category: 'Series',
    rating: '8.6',
    year: 2014,
    seasonsCount: 4,
    episodesCount: 85,
    genres: ['Sports', 'Comedy', 'Drama'],
    synopsis:
      'Determined to soar above blockers twice his height, Shoyo Hinata teams up with prodigy setter Tobio Kageyama to restore Karasuno High’s fallen volleyball powerhouse.',
    poster: posterStrikerImg,
    backdrop: posterStrikerImg,
    section: 'top-picks',
    episodes: makeEpisodes(
      'haikyu',
      2,
      4,
      24,
      posterStrikerImg,
      [
        'Endings and Beginnings',
        'The View From the Summit',
        'Synchronized Tempo Attack',
        'Match Point in Sendai',
      ],
      [
        'Hinata walks into the Karasuno gym only to find his middle-school nemesis already warming up at the net.',
        'A blinding quick set connects for the first time, turning rival instincts into an unstoppable weapon.',
        'Training camp drills push the fallen crows to reinvent their offense against powerhouse Tokyo schools.',
        'Every dive and decoy converges on a final rally with a ticket to Nationals hanging in the air.',
      ]
    ),
  },

  // MOVIES
  {
    id: 'shinobi-eclipse-movie',
    title: 'Shinobi Eclipse: Crimson Moon',
    category: 'Movie',
    rating: '8.9',
    year: 2024,
    seasonsCount: 1,
    episodesCount: 1,
    genres: ['Action', 'Adventure', 'Theatrical'],
    synopsis:
      'When a blood-red eclipse drains the chakra seals guarding five hidden nations, a rogue division must infiltrate a floating fortress before dawn breaks.',
    poster: posterBladeImg,
    backdrop: heroShinobiImg,
    section: 'hero',
    episodes: makeEpisodes(
      'shinobi-eclipse-movie',
      1,
      1,
      118,
      heroShinobiImg,
      ['Full Feature Presentation'],
      [
        'Feature-length theatrical cut featuring remastered 4K visuals, dynamic surround mix, and director commentary tracks.',
      ]
    ),
  },
  {
    id: 'voyage-laugh-tale',
    title: 'Voyage to the Golden Horizon',
    category: 'Movie',
    rating: '8.4',
    year: 2023,
    seasonsCount: 1,
    episodesCount: 1,
    genres: ['Adventure', 'Fantasy', 'Musical'],
    synopsis:
      'A lost maritime logbook leads rival pirate fleets into an amber whirlpool where a mythical island surfaces once every century.',
    poster: posterPirateImg,
    backdrop: posterPirateImg,
    section: 'trending',
    episodes: makeEpisodes(
      'voyage-laugh-tale',
      1,
      1,
      112,
      posterPirateImg,
      ['Full Feature Presentation'],
      ['Theatrical feature film restored in crisp widescreen with dual audio options.']
    ),
  },
  {
    id: 'lantern-blade-film',
    title: 'Blade of the Lantern: Dawn Arc',
    category: 'Movie',
    rating: '9.1',
    year: 2025,
    seasonsCount: 1,
    episodesCount: 1,
    genres: ['Dark Fantasy', 'Action'],
    synopsis:
      'Aboard a midnight express bound for the capital, four demon slayers confront a nightmare demon capable of trapping warriors inside their own memories.',
    poster: posterBladeImg,
    backdrop: posterBladeImg,
    section: 'trending',
    episodes: makeEpisodes(
      'lantern-blade-film',
      1,
      1,
      124,
      posterBladeImg,
      ['Full Feature Presentation'],
      ['Complete theatrical edition with theatrical soundscape and animated epilogue.']
    ),
  },
  {
    id: 'fortress-of-stone',
    title: 'The Citadel Beyond the Wall',
    category: 'Movie',
    rating: '8.6',
    year: 2022,
    seasonsCount: 1,
    episodesCount: 1,
    genres: ['Drama', 'Action', 'Fantasy'],
    synopsis:
      'An elite vanguard battalion races against an oncoming storm to seal the eastern gate before the night tide brings the colossi inland.',
    poster: posterTitanImg,
    backdrop: posterTitanImg,
    section: 'top-picks',
    episodes: makeEpisodes(
      'fortress-of-stone',
      1,
      1,
      108,
      posterTitanImg,
      ['Full Feature Presentation'],
      ['Feature presentation capturing the siege of the outer bastion in sweeping widescreen.']
    ),
  },
  {
    id: 'cursed-torii-zero',
    title: 'Shrine Zero: Spirit Pact',
    category: 'Movie',
    rating: '8.7',
    year: 2023,
    seasonsCount: 1,
    episodesCount: 1,
    genres: ['Supernatural', 'Action'],
    synopsis:
      'Years before the Shibuya curtain falls, a haunted apprentice learns to channel a vengeful guardian spirit under the guidance of Tokyo’s strongest sorcerer.',
    poster: posterShrineImg,
    backdrop: posterShrineImg,
    section: 'top-picks',
    episodes: makeEpisodes(
      'cursed-torii-zero',
      1,
      1,
      105,
      posterShrineImg,
      ['Full Feature Presentation'],
      ['Prequel theatrical feature exploring the origin of the Night Parade of a Hundred Demons.']
    ),
  },

  // TV SHOWS
  {
    id: 'grand-line-chronicles',
    title: 'Grand Line Chronicles',
    category: 'Tv Show',
    rating: '8.3',
    year: 2024,
    seasonsCount: 2,
    episodesCount: 16,
    genres: ['Live Action', 'Adventure', 'Fantasy'],
    synopsis:
      'A high-craft serialized adaptation bringing towering galleons, bustling port towns, and larger-than-life duels to episodic live-action television.',
    poster: posterPirateImg,
    backdrop: posterPirateImg,
    section: 'hero',
    episodes: makeEpisodes(
      'grand-line-chronicles',
      2,
      4,
      52,
      posterPirateImg,
      [
        'Romance Dawn at Shells Town',
        'The Chef of the Floating Sea',
        'Shadows Over Arlong Park',
        'Barrel of the East Blue',
      ],
      [
        'A young captain with a straw hat recruits a fierce bounty hunter and a cunning cartographer.',
        'At an oceanic restaurant, a sudden pirate armada tests the crew’s loyalty and grit.',
        'Deep within a coastal stronghold, long-buried debts come due before dawn.',
        'With sails mended, the crew sets compass toward the Reverse Mountain current.',
      ]
    ),
  },
  {
    id: 'hidden-leaf-archives',
    title: 'Hidden Leaf: Behind the Ink',
    category: 'Tv Show',
    rating: '8.0',
    year: 2023,
    seasonsCount: 1,
    episodesCount: 8,
    genres: ['Documentary', 'Animation Craft'],
    synopsis:
      'Step inside key animation studios as directors, sound designers, and storyboard artists break down iconic hand-drawn fight choreography.',
    poster: heroShinobiImg,
    backdrop: heroShinobiImg,
    section: 'trending',
    episodes: makeEpisodes(
      'hidden-leaf-archives',
      1,
      4,
      42,
      heroShinobiImg,
      [
        'Keyframes in Motion',
        'Scoring the Shinobi Duel',
        'Coloring Twilight Lanterns',
        'Legacy of the Storyboard',
      ],
      [
        'Veteran animators dissect timing charts and smear frames from landmark episode climaxes.',
        'Composer interviews reveal how traditional taiko percussion meets electric guitar.',
        'Color supervisors walk through lighting palettes for rain, ember, and night sequences.',
        'Original rough layouts compared frame-by-frame against finished broadcast footage.',
      ]
    ),
  },
  {
    id: 'egoist-camp-live',
    title: 'Egoist Pitch: Tactical Breakdown',
    category: 'Tv Show',
    rating: '8.1',
    year: 2025,
    seasonsCount: 1,
    episodesCount: 10,
    genres: ['Sports', 'Docuseries'],
    synopsis:
      'Former academy coaches and tactical analysts examine high-press formations, spatial awareness, and split-second finishing under floodlights.',
    poster: posterStrikerImg,
    backdrop: posterStrikerImg,
    section: 'trending',
    episodes: makeEpisodes(
      'egoist-camp-live',
      1,
      4,
      38,
      posterStrikerImg,
      [
        'Anatomy of a Counter-Press',
        'Half-Space Runs Under Rain',
        'The Art of the First Touch',
        'Penalty Box Composure',
      ],
      [
        'Tactical cameras trace off-ball movement during intense eleven-versus-eleven drills.',
        'Breaking down how wingers exploit blind spots behind high defensive lines.',
        'Slow-motion telemetry of ankle angle, hip rotation, and deceleration.',
        'Inside the mindset of strikers stepping up during stoppage time.',
      ]
    ),
  },
  {
    id: 'survey-corps-dispatch',
    title: 'Survey Corps Dispatch',
    category: 'Tv Show',
    rating: '8.6',
    year: 2022,
    seasonsCount: 2,
    episodesCount: 12,
    genres: ['Drama', 'Mystery', 'Sci-Fi'],
    synopsis:
      'An anthology drama chronicling scouts, cartographers, and engineers stationed along the outermost watchtowers during the long winter campaign.',
    poster: posterTitanImg,
    backdrop: posterTitanImg,
    section: 'top-picks',
    episodes: makeEpisodes(
      'survey-corps-dispatch',
      2,
      3,
      48,
      posterTitanImg,
      [
        'Watchtower Seventeen',
        'Signal Flare in the Fog',
        'Letters From Trost',
      ],
      [
        'A three-person reconnaissance team guards a crumbling stone outpost as supply lines freeze.',
        'Green and crimson smoke flares cross above the forest canopy, signaling an unexpected breach.',
        'Archivists uncover field journals hidden inside the inner masonry of the northern gate.',
      ]
    ),
  },
];

export const INITIAL_CONTINUE_WATCHING: ContinueWatchingItem[] = [
  {
    titleId: 'one-piece',
    episodeId: 'one-piece-s1-e2',
    season: 1,
    episodeNumber: 10,
    episodeTitle: 'Storm Over Twin Capes',
    seriesTitle: 'One Piece',
    poster: posterPirateImg,
    watchedSeconds: 1200,
    totalSeconds: 2400,
  },
  {
    titleId: 'demon-slayer',
    episodeId: 'demon-slayer-s1-e3',
    season: 1,
    episodeNumber: 5,
    episodeTitle: 'Lanterns in the Bamboo Grove',
    seriesTitle: 'Demon Slayer',
    poster: posterBladeImg,
    watchedSeconds: 1920,
    totalSeconds: 2400,
  },
  {
    titleId: 'attack-on-titan',
    episodeId: 'attack-on-titan-s1-e2',
    season: 1,
    episodeNumber: 2,
    episodeTitle: 'The Fall of Wall Maria',
    seriesTitle: 'Attack on Titan',
    poster: posterTitanImg,
    watchedSeconds: 680,
    totalSeconds: 1440,
  },
];

export const VIEWER_PROFILES: ViewerProfile[] = [
  {
    id: 'shinobi',
    name: 'Shabir',
    handle: '@shabir',
    accent: '#f47521',
    preferredQuality: '1080p',
    autoplayNext: true,
  },
  {
    id: 'captain',
    name: 'Luffy',
    handle: '@grandline',
    accent: '#eab308',
    preferredQuality: 'Auto',
    autoplayNext: true,
  },
  {
    id: 'striker',
    name: 'Isagi',
    handle: '@striker11',
    accent: '#38bdf8',
    preferredQuality: '720p',
    autoplayNext: false,
  },
];
