/**
 * Each subject gets its own look (site/looks.css + site/looks.js): colours, display font, the
 * header's background pattern and the story cards' illustrations, picked from what the subject is
 * about. A pack can name one in topic/site.yaml (site.look); otherwise the words in its name,
 * field and themes choose. "studio" (blue and grey) is the default.
 */
export const LOOKS: { id: string; re: RegExp }[] = [
  { id: "orbit", re: /\b(space|spaceflight|aero\w*|rocket\w*|satellite\w*|astronom\w*|nasa|planet\w*|orbit\w*|aviation|aircraft|airline\w*|drone\w*|launch\w*|mars|moon|lunar)\b/gi },
  { id: "atlas", re: /\b(geopolitic\w*|politic\w*|diplomac\w*|wars?|conflicts?|world affairs|international|elections?|government\w*|polic(y|ies)|sanctions?|defen[cs]e|military|nato|treaty|treaties|migration|refugees?|security)\b/gi },
  { id: "field", re: /\b(agri\w*|farm\w*|crops?|food\w*|livestock|cattle|grains?|soil|harvest\w*|wine\w*|coffee|cooking|recipes?|restaurants?|dairy|fertili[sz]er\w*)\b/gi },
  { id: "current", re: /\b(energy|clean energy|climate|solar|wind|batter(y|ies)|grids?|power|nuclear|oil|gas|hydrogen|ev|evs|electric vehicles?|carbon|renewables?|emissions?|utilities)\b/gi },
  { id: "ledger", re: /\b(financ\w*|markets?|stocks?|invest\w*|econom\w*|banks?|banking|crypto\w*|bitcoin|real estate|housing|trading|venture|startups?|business\w*|retail|fintech|inflation|rates?)\b/gi },
  { id: "pulse", re: /\b(health\w*|medic\w*|pharma\w*|biotech\w*|drugs?|injectables?|clinic\w*|diseases?|neuro\w*|cancer|wellness|nutrition|genes?|genetic\w*|biology|hospitals?|patients?|vaccines?|glp-1|obesity)\b/gi },
  { id: "circuit", re: /\b(ai|artificial intelligence|machine learning|llms?|software|tech\w*|chips?|semiconductor\w*|cyber\w*|robot\w*|computing|computers?|quantum|internet|developers?|programming|cloud|data cent(er|re)s?)\b/gi },
  { id: "canvas", re: /\b(art|arts|music\w*|films?|movies?|cinema|design|fashion|culture|books?|literature|history|architecture|photograph\w*|theat(er|re)|games?|gaming|museums?|poetry)\b/gi },
  { id: "arena", re: /\b(sports?|football|soccer|basketball|baseball|tennis|golf|f1|formula 1|olympic\w*|nba|nfl|mlb|nhl|running|marathon\w*|fitness|cycling|esports|athletes?|league\w*)\b/gi },
  { id: "terra", re: /\b(nature|environment\w*|oceans?|wildlife|biodiversity|forests?|travel\w*|geograph\w*|weather|earth|marine|birds?|conservation|national parks?|hiking|outdoors?|animals?)\b/gi },
];
export const LOOK_IDS = ["studio", ...LOOKS.map((l) => l.id)];

/** The look whose words appear most (name and field count double); "studio" when none do. */
export function pickLook(text: { name?: string; domain?: string; themes?: string[] }, chosen?: string): string {
  if (chosen && LOOK_IDS.includes(chosen)) return chosen;
  const head = `${text.name ?? ""} ${text.domain ?? ""}`, rest = (text.themes ?? []).join(" ; ");
  let best = "studio", top = 0;
  for (const { id, re } of LOOKS) {
    const n = (head.match(re)?.length ?? 0) * 2 + (rest.match(re)?.length ?? 0);
    if (n > top) { top = n; best = id; }
  }
  return best;
}
