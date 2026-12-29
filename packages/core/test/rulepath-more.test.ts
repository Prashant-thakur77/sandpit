// The newer sentence shapes: more things to add, weather, scenes, signs, timers, goals, lives,
// gravity, the pace of a game and sound. Every row is a sentence a child might say, the game it is
// said to, and the patch plain code must give for it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SENTENCE_RULES_MORE } from '../src/data.js';
import { checkGame } from '../src/game.js';
import { applyPatch, checkPatch } from '../src/patch.js';
import { RULE_SHAPES, alternative, rulePath } from '../src/rulepath.js';
import { sortSentence } from '../src/sorter.js';
import type { Game } from '../src/types.js';

type Kind = 'cat' | 'space' | 'maze' | 'runner' | 'catcher' | 'bounce';

// The starter games are read from the kit's own files, so these tests always see what a child starts with.
function start(kind: Kind): Game {
  return JSON.parse(readFileSync(new URL(`../../kit/templates/${kind}.json`, import.meta.url), 'utf8')) as Game;
}

function after(kind: Kind, ...sentences: string[]): Game {
  let game = start(kind);
  for (const sentence of sentences) {
    const r = rulePath(sentence, game);
    if (!r || r.note !== undefined) throw new Error(`"${sentence}" gave no patch`);
    game = applyPatch(game, r.patch);
  }
  return game;
}

const rep = (path: string, value: unknown) => ({ op: 'replace', path, value });
const add = (path: string, value: unknown) => ({ op: 'add', path, value });
const rem = (path: string) => ({ op: 'remove', path });

// [the game, the sentence, the rule, the patch, what the child is told]
const TABLE: [kind: Kind, sentence: string, rule: string, patch: unknown[], summary: string][] = [
  ["cat", "make it snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "let it snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "i want snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "i want it to snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "can it snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "add snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "snow please", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "make it rain", "R66", [{"op":"add","path":"/world/weather","value":"rain"}], "It is raining now."],
  ["cat", "add some rain", "R66", [{"op":"add","path":"/world/weather","value":"rain"}], "It is raining now."],
  ["cat", "can there be rain", "R66", [{"op":"add","path":"/world/weather","value":"rain"}], "It is raining now."],
  ["cat", "make it rainy", "R66", [{"op":"add","path":"/world/weather","value":"rain"}], "It is raining now."],
  ["cat", "add stars at night", "R66", [{"op":"add","path":"/world/weather","value":"stars"},{"op":"replace","path":"/world/sky","value":"night"}], "It is full of stars now."],
  ["cat", "i want stars in the sky", "R66", [{"op":"add","path":"/world/weather","value":"stars"},{"op":"replace","path":"/world/sky","value":"night"}], "It is full of stars now."],
  ["cat", "make the sky starry", "R66", [{"op":"add","path":"/world/weather","value":"stars"},{"op":"replace","path":"/world/sky","value":"night"}], "It is full of stars now."],
  ["cat", "make it a beach", "R70", [{"op":"add","path":"/world/scene","value":"beach"}], "It looks like a beach now."],
  ["cat", "make it a forest", "R70", [{"op":"add","path":"/world/scene","value":"forest"},{"op":"replace","path":"/world/ground","value":"green"}], "It looks like a forest now."],
  ["cat", "put it in space", "R70", [{"op":"add","path":"/world/scene","value":"space"},{"op":"replace","path":"/world/sky","value":"night"},{"op":"replace","path":"/world/ground","value":"grey"}], "It looks like space now."],
  ["cat", "make the background a city", "R70", [{"op":"add","path":"/world/scene","value":"city"},{"op":"replace","path":"/world/sky","value":"navy"},{"op":"replace","path":"/world/ground","value":"grey"}], "It looks like a city now."],
  ["cat", "i want a beach background", "R70", [{"op":"add","path":"/world/scene","value":"beach"}], "It looks like a beach now."],
  ["cat", "go to the beach", "R70", [{"op":"add","path":"/world/scene","value":"beach"}], "It looks like a beach now."],
  ["cat", "can it be in the city", "R70", [{"op":"add","path":"/world/scene","value":"city"},{"op":"replace","path":"/world/sky","value":"navy"},{"op":"replace","path":"/world/ground","value":"grey"}], "It looks like a city now."],
  ["cat", "make it look like a forest", "R70", [{"op":"add","path":"/world/scene","value":"forest"},{"op":"replace","path":"/world/ground","value":"green"}], "It looks like a forest now."],
  ["cat", "make it a snow land", "R70", [{"op":"add","path":"/world/scene","value":"snow"},{"op":"replace","path":"/world/sky","value":"silver"},{"op":"replace","path":"/world/ground","value":"white"}], "It looks like a snow land now."],
  ["cat", "put it in the snow", "R70", [{"op":"add","path":"/world/scene","value":"snow"},{"op":"replace","path":"/world/sky","value":"silver"},{"op":"replace","path":"/world/ground","value":"white"}], "It looks like a snow land now."],
  ["cat", "add a robot", "R32", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Robot","shape":"robot","color":"grey","x":300,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new robot."],
  ["cat", "can there be a robot", "R32", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Robot","shape":"robot","color":"grey","x":300,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new robot."],
  ["cat", "add a robbot", "R32", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Robot","shape":"robot","color":"grey","x":300,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new robot."],
  ["cat", "add a gost", "R60", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new ghost."],
  ["cat", "add 3 ghosts", "R29", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b3","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":660,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":100,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b4","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":210,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There are 3 new ghosts."],
  ["cat", "put 3 more coins", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"coin","color":"gold","x":660,"y":374,"w":24,"h":24,"points":1}}], "There are 3 new coins."],
  ["cat", "add a few coins", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"coin","color":"gold","x":660,"y":374,"w":24,"h":24,"points":1}}], "There are 3 new coins."],
  ["cat", "add lots of coins", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"coin","color":"gold","x":660,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c7","kind":"coin","shape":"coin","color":"gold","x":210,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c8","kind":"coin","shape":"coin","color":"gold","x":390,"y":374,"w":24,"h":24,"points":1}}], "There are 5 new coins."],
  ["cat", "add a couple of bees", "R29", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Bee","shape":"bee","color":"yellow","x":300,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b3","kind":"enemy","name":"Bee","shape":"bee","color":"yellow","x":480,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There are 2 new bees."],
  ["cat", "add three frogs", "R29", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Frog","shape":"frog","color":"green","x":300,"y":370,"w":40,"h":40}},{"op":"add","path":"/things/-","value":{"id":"d4","kind":"decor","name":"Frog","shape":"frog","color":"green","x":660,"y":370,"w":40,"h":40}},{"op":"add","path":"/things/-","value":{"id":"d5","kind":"decor","name":"Frog","shape":"frog","color":"green","x":210,"y":370,"w":40,"h":40}}], "There are 3 new frogs."],
  ["cat", "i need a bunny", "R60", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Bunny","shape":"bunny","color":"white","x":300,"y":370,"w":40,"h":40}}], "There is a new bunny."],
  ["cat", "can i have a snowman", "R60", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Snowman","shape":"snowman","color":"white","x":660,"y":346,"w":48,"h":64}}], "There is a new snowman."],
  ["cat", "add two snowmen", "R29", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Snowman","shape":"snowman","color":"white","x":660,"y":346,"w":48,"h":64}},{"op":"add","path":"/things/-","value":{"id":"d4","kind":"decor","name":"Snowman","shape":"snowman","color":"white","x":390,"y":346,"w":48,"h":64}}], "There are 2 new snowmen."],
  ["cat", "add a crown", "R61", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"crown","color":"gold","x":300,"y":374,"w":32,"h":24,"points":5}}], "There is a new crown."],
  ["cat", "add a heart", "R61", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"heart","color":"red","x":300,"y":374,"w":24,"h":24,"points":2}}], "There is a new heart."],
  ["cat", "add an apple", "R61", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"apple","color":"red","x":300,"y":370,"w":28,"h":28,"points":1}}], "There is a new apple."],
  ["cat", "add a rocket", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"rocket","color":"silver","x":660,"y":338,"w":40,"h":72}}], "There is a new rocket."],
  ["cat", "add a mushroom", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"mushroom","color":"red","x":300,"y":370,"w":40,"h":40}}], "There is a new mushroom."],
  ["cat", "add a flower", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"flower","color":"pink","x":300,"y":362,"w":32,"h":48}}], "There is a new flower."],
  ["cat", "add a rock", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"rock","color":"grey","x":300,"y":378,"w":40,"h":32}}], "There is a new rock."],
  ["cat", "add a house", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"house","color":"cream","x":390,"y":314,"w":96,"h":96}}], "There is a new house."],
  ["cat", "add a sun", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"sun","color":"yellow","x":100,"y":60,"w":64,"h":64}}], "There is a new sun."],
  ["cat", "add a moon", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"moon","color":"cream","x":100,"y":60,"w":48,"h":48}}], "There is a new moon."],
  ["cat", "add a hole", "R63", [{"op":"add","path":"/things/-","value":{"id":"h1","kind":"pit","shape":"box","color":"black","x":300,"y":410,"w":80,"h":40}}], "There is a new hole in the ground."],
  ["cat", "add a pit", "R63", [{"op":"add","path":"/things/-","value":{"id":"h1","kind":"pit","shape":"box","color":"black","x":300,"y":410,"w":80,"h":40}}], "There is a new hole in the ground."],
  ["cat", "add a lift", "R64", [{"op":"add","path":"/things/-","value":{"id":"p3","kind":"platform","shape":"box","color":"grey","x":300,"y":300,"w":120,"h":20,"move":{"dx":0,"dy":-1,"range":120,"speed":60}}}], "There is a new lift. It moves."],
  ["cat", "add a moving platform", "R64", [{"op":"add","path":"/things/-","value":{"id":"p3","kind":"platform","shape":"box","color":"brown","x":300,"y":300,"w":120,"h":20,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new platform. It moves."],
  ["cat", "add a platform that goes up and down", "R64", [{"op":"add","path":"/things/-","value":{"id":"p3","kind":"platform","shape":"box","color":"brown","x":300,"y":300,"w":120,"h":20,"move":{"dx":0,"dy":-1,"range":120,"speed":60}}}], "There is a new platform. It moves."],
  ["cat", "add a flying ghost", "R60", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new ghost."],
  ["cat", "add a sign that says Go this way", "R67", [{"op":"add","path":"/things/-","value":{"id":"g1","kind":"decor","shape":"sign","color":"cream","x":300,"y":362,"w":96,"h":48,"text":"Go this way"}}], "There is a new sign. It says \"Go this way\"."],
  ["cat", "put a sign saying Hello there", "R67", [{"op":"add","path":"/things/-","value":{"id":"g1","kind":"decor","shape":"sign","color":"cream","x":300,"y":362,"w":96,"h":48,"text":"Hello there"}}], "There is a new sign. It says \"Hello there\"."],
  ["cat", "make him jump higher", "R01", [{"op":"replace","path":"/hero/jump","value":650}], "Cat jumps higher now."],
  ["cat", "make me jump higher", "R01", [{"op":"replace","path":"/hero/jump","value":650}], "Cat jumps higher now."],
  ["cat", "i want the cat to be bigger", "R09", [{"op":"replace","path":"/hero/size","value":60},{"op":"replace","path":"/hero/y","value":350}], "Cat is bigger now."],
  ["cat", "can the cat be bigger", "R09", [{"op":"replace","path":"/hero/size","value":60},{"op":"replace","path":"/hero/y","value":350}], "Cat is bigger now."],
  ["cat", "the cat should be faster", "R07", [{"op":"replace","path":"/hero/speed","value":275}], "Cat is faster now."],
  ["cat", "grow the cat", "R09", [{"op":"replace","path":"/hero/size","value":60},{"op":"replace","path":"/hero/y","value":350}], "Cat is bigger now."],
  ["cat", "shrink the blob", "R45", [{"op":"replace","path":"/things/5/w","value":24},{"op":"replace","path":"/things/5/h","value":24},{"op":"replace","path":"/things/5/y","value":386}], "Blob is smaller now."],
  ["cat", "the cat is too slow", "R07", [{"op":"replace","path":"/hero/speed","value":275}], "Cat is faster now."],
  ["cat", "it is too hard", "R56", [{"op":"replace","path":"/things/5/move/speed","value":45},{"op":"replace","path":"/hero/lives","value":4}], "The game is easier now."],
  ["cat", "make the cat bigger and red", "R09+R12", [{"op":"replace","path":"/hero/size","value":60},{"op":"replace","path":"/hero/y","value":350},{"op":"replace","path":"/hero/color","value":"red"}], "Cat is bigger now. Cat is red now."],
  ["cat", "make the blob bigger and red", "R45+R15", [{"op":"replace","path":"/things/5/w","value":40},{"op":"replace","path":"/things/5/h","value":40},{"op":"replace","path":"/things/5/y","value":370},{"op":"replace","path":"/things/5/color","value":"red"}], "Blob is bigger now. Blob is red now."],
  ["cat", "make it snow and add a ghost", "R66+R60", [{"op":"add","path":"/world/weather","value":"snow"},{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "It is snowing now. There is a new ghost."],
  ["cat", "add a 30 second timer", "R72", [{"op":"add","path":"/rules/timer","value":30}], "You have 30 seconds now."],
  ["cat", "set the timer to 20 seconds", "R72", [{"op":"add","path":"/rules/timer","value":20}], "You have 20 seconds now."],
  ["cat", "add a 2 minute timer", "R72", [{"op":"add","path":"/rules/timer","value":120}], "You have 120 seconds now."],
  ["cat", "you only get 45 seconds", "R72", [{"op":"add","path":"/rules/timer","value":45}], "You have 45 seconds now."],
  ["cat", "when i win say Hooray", "R53", [{"op":"replace","path":"/text/win","value":"Hooray"}], "When you win it says \"Hooray\" now."],
  ["cat", "make the win message You did it", "R53", [{"op":"replace","path":"/text/win","value":"You did it"}], "When you win it says \"You did it\" now."],
  ["cat", "say Well done when I win", "R53", [{"op":"replace","path":"/text/win","value":"Well done"}], "When you win it says \"Well done\" now."],
  ["cat", "when i lose say Oh dear", "R54", [{"op":"replace","path":"/text/lose","value":"Oh dear"}], "When you lose it says \"Oh dear\" now."],
  ["cat", "when i die say Bad luck", "R54", [{"op":"replace","path":"/text/lose","value":"Bad luck"}], "When you lose it says \"Bad luck\" now."],
  ["cat", "change the lose message to Never mind", "R54", [{"op":"replace","path":"/text/lose","value":"Never mind"}], "When you lose it says \"Never mind\" now."],
  ["cat", "say Oops when I lose", "R54", [{"op":"replace","path":"/text/lose","value":"Oops"}], "When you lose it says \"Oops\" now."],
  ["cat", "5 lives", "R25", [{"op":"replace","path":"/hero/lives","value":5}], "Cat has 5 lives now."],
  ["cat", "i want 5 lives", "R25", [{"op":"replace","path":"/hero/lives","value":5}], "Cat has 5 lives now."],
  ["cat", "give me 5 lives", "R25", [{"op":"replace","path":"/hero/lives","value":5}], "Cat has 5 lives now."],
  ["cat", "add a life", "R24", [{"op":"replace","path":"/hero/lives","value":4}], "Cat has 4 lives now."],
  ["cat", "one more life", "R24", [{"op":"replace","path":"/hero/lives","value":4}], "Cat has 4 lives now."],
  ["cat", "lose a life", "R26", [{"op":"replace","path":"/hero/lives","value":2}], "Cat has 2 lives now."],
  ["cat", "set lives to 7", "R25", [{"op":"replace","path":"/hero/lives","value":7}], "Cat has 7 lives now."],
  ["cat", "make gravity stronger", "R27", [{"op":"replace","path":"/world/gravity","value":1750}], "Things fall faster now."],
  ["cat", "make gravity low", "R27", [{"op":"replace","path":"/world/gravity","value":1050}], "Things fall slower now."],
  ["cat", "turn gravity down", "R27", [{"op":"replace","path":"/world/gravity","value":1050}], "Things fall slower now."],
  ["cat", "less gravity", "R27", [{"op":"replace","path":"/world/gravity","value":1050}], "Things fall slower now."],
  ["cat", "no gravity", "R27", [{"op":"replace","path":"/world/gravity","value":200}], "Things fall slower now."],
  ["cat", "make it heavy", "R27", [{"op":"replace","path":"/world/gravity","value":1750}], "Things fall faster now."],
  ["cat", "make things fall slower", "R27", [{"op":"replace","path":"/world/gravity","value":1050}], "Things fall slower now."],
  ["cat", "i want to float", "R27", [{"op":"replace","path":"/world/gravity","value":700}], "Things fall slower now."],
  ["cat", "you win at 3 points", "R75", [{"op":"replace","path":"/rules/win","value":"score"},{"op":"add","path":"/rules/goal","value":3}], "You win with 3 points now."],
  ["cat", "get 2 points to win", "R75", [{"op":"replace","path":"/rules/win","value":"score"},{"op":"add","path":"/rules/goal","value":2}], "You win with 2 points now."],
  ["cat", "only 2 coins", "R76", [{"op":"remove","path":"/things/4"}], "There are 2 coins now."],
  ["cat", "there should be 5 coins", "R76", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}}], "There are 5 coins now."],
  ["cat", "fewer coins", "R77", [{"op":"remove","path":"/things/4"}], "One of the coins is gone."],
  ["cat", "less baddies", "R77", [{"op":"remove","path":"/things/5"}], "One of the baddies is gone."],
  ["cat", "no sound", "R80", [{"op":"add","path":"/audio","value":{"on":false}}], "The sound is off now."],
  ["cat", "turn the sound off", "R80", [{"op":"add","path":"/audio","value":{"on":false}}], "The sound is off now."],
  ["cat", "turn off the sound", "R80", [{"op":"add","path":"/audio","value":{"on":false}}], "The sound is off now."],
  ["cat", "turn the music on", "R81", [{"op":"add","path":"/audio","value":{"music":true}}], "The music is on now."],
  ["cat", "play music", "R81", [{"op":"add","path":"/audio","value":{"music":true}}], "The music is on now."],
  ["cat", "music please", "R81", [{"op":"add","path":"/audio","value":{"music":true}}], "The music is on now."],
  ["cat", "play spooky music", "R82", [{"op":"add","path":"/audio","value":{"music":true,"tune":"spooky"}}], "The music is spooky now."],
  ["cat", "make the music calm", "R82", [{"op":"add","path":"/audio","value":{"music":true,"tune":"calm"}}], "The music is calm now."],
  ["cat", "make the jump sound higher", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"jump":1.25}}}], "The jump sound is higher now."],
  ["cat", "make the coin sound a lot lower", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"coin":0.5}}}], "The coin sound is lower now."],
  ["cat", "make the sounds higher", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"jump":1.25,"coin":1.25,"hurt":1.25,"win":1.25,"lose":1.25}}}], "The sounds are higher now."],
  ["cat", "make it faster", "R07", [{"op":"replace","path":"/hero/speed","value":275}], "Cat is faster now."],
  ["cat", "turn the coins into gems", "R20", [{"op":"replace","path":"/things/2/shape","value":"gem"},{"op":"replace","path":"/things/3/shape","value":"gem"},{"op":"replace","path":"/things/4/shape","value":"gem"}], "The coins are gems now."],
  ["cat", "make the cat a ghost", "R19", [{"op":"replace","path":"/hero/shape","value":"ghost"}], "Cat is a ghost now."],
  ["cat", "turn the cat into a bunny", "R19", [{"op":"replace","path":"/hero/shape","value":"bunny"}], "Cat is a bunny now."],
  ["cat", "i want it in space", "R70", [{"op":"add","path":"/world/scene","value":"space"},{"op":"replace","path":"/world/sky","value":"night"},{"op":"replace","path":"/world/ground","value":"grey"}], "It looks like space now."],
  ["cat", "make the platforms blue", "R15", [{"op":"replace","path":"/things/0/color","value":"blue"},{"op":"replace","path":"/things/1/color","value":"blue"}], "The platforms are blue now."],
  ["runner", "make the game faster", "R78", [{"op":"replace","path":"/world/pace","value":250}], "The game is faster now."],
  ["runner", "make everything a lot slower", "R78", [{"op":"replace","path":"/world/pace","value":100}], "The game is slower now."],
  ["runner", "speed up the game", "R78", [{"op":"replace","path":"/world/pace","value":250}], "The game is faster now."],
  ["runner", "make dash faster", "R07", [{"op":"replace","path":"/hero/speed","value":200}], "Dash is faster now."],
  ["runner", "make the dog bigger and red", "R09+R12", [{"op":"replace","path":"/hero/size","value":60},{"op":"replace","path":"/hero/y","value":350},{"op":"replace","path":"/hero/color","value":"red"}], "Dash is bigger now. Dash is red now."],
  ["runner", "add a rock", "R62", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","shape":"rock","color":"grey","x":700,"y":378,"w":40,"h":32}}], "There is a new rock."],
  ["runner", "add 3 more spikes", "R29", [{"op":"add","path":"/things/-","value":{"id":"s2","kind":"spike","shape":"spike","color":"grey","x":700,"y":386,"w":32,"h":24}},{"op":"add","path":"/things/-","value":{"id":"s3","kind":"spike","shape":"spike","color":"grey","x":340,"y":386,"w":32,"h":24}},{"op":"add","path":"/things/-","value":{"id":"s4","kind":"spike","shape":"spike","color":"grey","x":610,"y":386,"w":32,"h":24}}], "There are 3 new spikes."],
  ["runner", "add a coin", "R28", [{"op":"add","path":"/things/-","value":{"id":"c2","kind":"coin","shape":"coin","color":"gold","x":700,"y":374,"w":24,"h":24,"points":1}}], "There is a new coin."],
  ["runner", "add a hole", "R63", [{"op":"add","path":"/things/-","value":{"id":"h1","kind":"pit","shape":"box","color":"black","x":300,"y":410,"w":80,"h":40}}], "There is a new hole in the ground."],
  ["runner", "add a ghost", "R60", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":700,"y":370,"w":40,"h":40}}], "There is a new ghost."],
  ["runner", "do not speed up", "R79", [{"op":"replace","path":"/world/grow","value":0}], "The game keeps one speed now."],
  ["runner", "make it speed up faster", "R79", [{"op":"replace","path":"/world/grow","value":8}], "The game speeds up more now."],
  ["runner", "you win at 20 points", "R75", [{"op":"replace","path":"/rules/goal","value":20}], "You win with 20 points now."],
  ["runner", "add a 30 second timer", "R72", [{"op":"add","path":"/rules/timer","value":30}], "You have 30 seconds now."],
  ["runner", "no music", "R81", [{"op":"replace","path":"/audio/music","value":false}], "The music is off now."],
  ["runner", "turn the music off", "R81", [{"op":"replace","path":"/audio/music","value":false}], "The music is off now."],
  ["runner", "play calm music", "R82", [{"op":"replace","path":"/audio/tune","value":"calm"}], "The music is calm now."],
  ["runner", "no sound", "R80", [{"op":"add","path":"/audio/on","value":false}], "The sound is off now."],
  ["runner", "make it snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["runner", "make it a city", "R70", [{"op":"replace","path":"/world/scene","value":"city"},{"op":"replace","path":"/world/sky","value":"navy"},{"op":"replace","path":"/world/ground","value":"grey"}], "It looks like a city now."],
  ["runner", "make him jump higher", "R01", [{"op":"replace","path":"/hero/jump","value":750}], "Dash jumps higher now."],
  ["catcher", "make things fall faster", "R78", [{"op":"replace","path":"/world/pace","value":175}], "The game is faster now."],
  ["catcher", "make the game slower", "R78", [{"op":"replace","path":"/world/pace","value":105}], "The game is slower now."],
  ["catcher", "add an apple", "R61", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"apple","color":"red","x":100,"y":0,"w":28,"h":28,"points":1}}], "There is a new apple."],
  ["catcher", "add 3 apples", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"apple","color":"red","x":100,"y":0,"w":28,"h":28,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"apple","color":"red","x":700,"y":20,"w":28,"h":28,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"apple","color":"red","x":180,"y":90,"w":28,"h":28,"points":1}}], "There are 3 new apples."],
  ["catcher", "add a rock", "R62", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","shape":"rock","color":"grey","x":100,"y":0,"w":40,"h":32}}], "There is a new rock."],
  ["catcher", "add a bee", "R60", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Bee","shape":"bee","color":"yellow","x":100,"y":0,"w":32,"h":32}}], "There is a new bee."],
  ["catcher", "add a crown", "R61", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"crown","color":"gold","x":100,"y":0,"w":32,"h":24,"points":5}}], "There is a new crown."],
  ["catcher", "fewer apples", "R77", [{"op":"remove","path":"/things/2"}], "One of the apples is gone."],
  ["catcher", "only 1 apple", "R76", [{"op":"remove","path":"/things/2"},{"op":"remove","path":"/things/1"}], "There is 1 apple now."],
  ["catcher", "get 20 points to win", "R75", [{"op":"replace","path":"/rules/goal","value":20}], "You win with 20 points now."],
  ["catcher", "make the apples bigger", "R45", [{"op":"replace","path":"/things/0/w","value":40},{"op":"replace","path":"/things/0/h","value":40},{"op":"replace","path":"/things/0/y","value":32},{"op":"replace","path":"/things/1/w","value":40},{"op":"replace","path":"/things/1/h","value":40},{"op":"replace","path":"/things/2/w","value":40},{"op":"replace","path":"/things/2/h","value":40},{"op":"replace","path":"/things/2/y","value":102}], "The apples are bigger now."],
  ["catcher", "make pip faster", "R07", [{"op":"replace","path":"/hero/speed","value":375}], "Pip is faster now."],
  ["catcher", "turn the apples into hearts", "R20", [{"op":"replace","path":"/things/0/shape","value":"heart"},{"op":"replace","path":"/things/1/shape","value":"heart"},{"op":"replace","path":"/things/2/shape","value":"heart"}], "The apples are hearts now."],
  ["bounce", "make the ball faster", "R78", [{"op":"replace","path":"/world/pace","value":325}], "The game is faster now."],
  ["bounce", "add a ball", "R65", [{"op":"add","path":"/things/-","value":{"id":"o2","kind":"bouncer","shape":"ball","color":"white","x":300,"y":200,"w":24,"h":24}}], "There is a new ball."],
  ["bounce", "add 3 stars", "R29", [{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"star","color":"yellow","x":186,"y":160,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c7","kind":"coin","shape":"star","color":"yellow","x":450,"y":160,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c8","kind":"coin","shape":"star","color":"yellow","x":580,"y":160,"w":24,"h":24,"points":1}}], "There are 3 new stars."],
  ["bounce", "add a star", "R36", [{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"star","color":"yellow","x":186,"y":160,"w":24,"h":24,"points":1}}], "There is a new star."],
  ["bounce", "make the ball bigger", "R45", [{"op":"replace","path":"/things/0/w","value":30},{"op":"replace","path":"/things/0/h","value":30},{"op":"replace","path":"/things/0/y","value":214}], "Ball is bigger now."],
  ["bounce", "make bot bigger", "R09", [{"op":"replace","path":"/hero/size","value":80},{"op":"replace","path":"/hero/y","value":330}], "Bot is bigger now."],
  ["bounce", "add a platform", "R30", [{"op":"add","path":"/things/-","value":{"id":"p1","kind":"platform","shape":"box","color":"brown","x":300,"y":300,"w":120,"h":20}}], "There is a new platform."],
  ["bounce", "you win at 3 points", "R75", [{"op":"replace","path":"/rules/win","value":"score"},{"op":"add","path":"/rules/goal","value":3}], "You win with 3 points now."],
  ["bounce", "make it rain", "R66", [{"op":"replace","path":"/world/weather","value":"rain"}], "It is raining now."],
  ["bounce", "stop the weather", "R69", [{"op":"remove","path":"/world/weather"}], "The weather is clear now."],
  ["bounce", "no background", "R71", [{"op":"remove","path":"/world/scene"}], "The background is plain now."],
  ["bounce", "make the game faster", "R78", [{"op":"replace","path":"/world/pace","value":325}], "The game is faster now."],
  ["space", "more time", "R57", [{"op":"replace","path":"/rules/seconds","value":38}], "The game lasts 38 seconds now."],
  ["maze", "add a hole", "R63", [{"op":"add","path":"/things/-","value":{"id":"h1","kind":"pit","shape":"box","color":"black","x":120,"y":410,"w":80,"h":40}}], "There is a new hole in the ground."],
  ["maze", "add a lift", "R64", [{"op":"add","path":"/things/-","value":{"id":"p5","kind":"platform","shape":"box","color":"grey","x":480,"y":240,"w":120,"h":20,"move":{"dx":0,"dy":-1,"range":120,"speed":60}}}], "There is a new lift. It moves."],
  ["cat", "add a star", "R36", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"star","color":"yellow","x":100,"y":60,"w":24,"h":24}}], "There is a new star."],
  ["cat", "add a dragin", "R32", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Dragon","shape":"dragon","color":"red","x":300,"y":362,"w":48,"h":48,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new dragon."],
  ["cat", "add two robbots", "R29", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Robot","shape":"robot","color":"grey","x":300,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b3","kind":"enemy","name":"Robot","shape":"robot","color":"grey","x":480,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There are 2 new robots."],
  ["cat", "add a platfrom", "R30", [{"op":"add","path":"/things/-","value":{"id":"p3","kind":"platform","shape":"box","color":"brown","x":300,"y":300,"w":120,"h":20}}], "There is a new platform."],
  ["cat", "add 2 coyns", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}}], "There are 2 new coins."],
  ["cat", "add a goast", "R60", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new ghost."],
  ["cat", "make the enemys faster", "R41", [{"op":"replace","path":"/things/5/move/speed","value":75}], "Blob is faster now."],
  ["cat", "add a mushrom", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"mushroom","color":"red","x":300,"y":370,"w":40,"h":40}}], "There is a new mushroom."],
  ["cat", "add a snoman", "R60", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Snowman","shape":"snowman","color":"white","x":660,"y":346,"w":48,"h":64}}], "There is a new snowman."],
  ["cat", "add a roket", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"rocket","color":"silver","x":660,"y":338,"w":40,"h":72}}], "There is a new rocket."],
  ["cat", "add a flowr", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"flower","color":"pink","x":300,"y":362,"w":32,"h":48}}], "There is a new flower."],
  ["cat", "add a bunnie", "R60", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Bunny","shape":"bunny","color":"white","x":300,"y":370,"w":40,"h":40}}], "There is a new bunny."],
  ["cat", "add a froggy", "R60", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Frog","shape":"frog","color":"green","x":300,"y":370,"w":40,"h":40}}], "There is a new frog."],
  ["cat", "add a kitty", "R32", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Cat","shape":"cat","color":"orange","x":300,"y":370,"w":40,"h":40}}], "There is a new cat."],
  ["cat", "add a doggy", "R32", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Dog","shape":"dog","color":"brown","x":300,"y":370,"w":40,"h":40}}], "There is a new dog."],
  ["cat", "turn the musik on", "R81", [{"op":"add","path":"/audio","value":{"music":true}}], "The music is on now."],
  ["cat", "make gravety low", "R27", [{"op":"replace","path":"/world/gravity","value":1050}], "Things fall slower now."],
  ["cat", "make the backround a forrest", "R70", [{"op":"add","path":"/world/scene","value":"forest"},{"op":"replace","path":"/world/ground","value":"green"}], "It looks like a forest now."],
  ["cat", "go to the beech", "R70", [{"op":"add","path":"/world/scene","value":"beach"}], "It looks like a beach now."],
  ["cat", "add a sine that says Hi", "R67", [{"op":"add","path":"/things/-","value":{"id":"g1","kind":"decor","shape":"sign","color":"cream","x":300,"y":362,"w":96,"h":48,"text":"Hi"}}], "There is a new sign. It says \"Hi\"."],
  ["cat", "add five coins", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"coin","color":"gold","x":660,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c7","kind":"coin","shape":"coin","color":"gold","x":210,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c8","kind":"coin","shape":"coin","color":"gold","x":390,"y":374,"w":24,"h":24,"points":1}}], "There are 5 new coins."],
  ["cat", "add a couple of rocks", "R29", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"rock","color":"grey","x":300,"y":378,"w":40,"h":32}},{"op":"add","path":"/things/-","value":{"id":"d4","kind":"decor","shape":"rock","color":"grey","x":660,"y":378,"w":40,"h":32}}], "There are 2 new rocks."],
  ["cat", "add several flowers", "R29", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"flower","color":"pink","x":300,"y":362,"w":32,"h":48}},{"op":"add","path":"/things/-","value":{"id":"d4","kind":"decor","shape":"flower","color":"pink","x":480,"y":362,"w":32,"h":48}},{"op":"add","path":"/things/-","value":{"id":"d5","kind":"decor","shape":"flower","color":"pink","x":660,"y":362,"w":32,"h":48}},{"op":"add","path":"/things/-","value":{"id":"d6","kind":"decor","shape":"flower","color":"pink","x":210,"y":362,"w":32,"h":48}}], "There are 4 new flowers."],
  ["cat", "add many apples", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"apple","color":"red","x":300,"y":370,"w":28,"h":28,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"apple","color":"red","x":480,"y":370,"w":28,"h":28,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"apple","color":"red","x":660,"y":370,"w":28,"h":28,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c7","kind":"coin","shape":"apple","color":"red","x":210,"y":370,"w":28,"h":28,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c8","kind":"coin","shape":"apple","color":"red","x":390,"y":370,"w":28,"h":28,"points":1}}], "There are 5 new apples."],
  ["cat", "add two more ghosts", "R29", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b3","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":660,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":100,"speed":60}}}], "There are 2 new ghosts."],
  ["cat", "put four more coins", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"coin","color":"gold","x":660,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c7","kind":"coin","shape":"coin","color":"gold","x":210,"y":374,"w":24,"h":24,"points":1}}], "There are 4 new coins."],
  ["cat", "add some more coins", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"coin","color":"gold","x":660,"y":374,"w":24,"h":24,"points":1}}], "There are 3 new coins."],
  ["cat", "add a few more bees", "R29", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Bee","shape":"bee","color":"yellow","x":300,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b3","kind":"enemy","name":"Bee","shape":"bee","color":"yellow","x":480,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b4","kind":"enemy","name":"Bee","shape":"bee","color":"yellow","x":660,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":108,"speed":60}}}], "There are 3 new bees."],
  ["cat", "there should be three blobs", "R76", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Blob","shape":"blob","color":"green","x":300,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b3","kind":"enemy","name":"Blob","shape":"blob","color":"green","x":480,"y":378,"w":32,"h":32,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There are 3 blobs now."],
  ["cat", "only one coin", "R76", [{"op":"remove","path":"/things/4"},{"op":"remove","path":"/things/3"}], "There is 1 coin now."],
  ["cat", "only 2 ghosts", "R29", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"add","path":"/things/-","value":{"id":"b3","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":660,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":100,"speed":60}}}], "There are 2 new ghosts."],
  ["cat", "make it snow and turn the music on", "R66+R81", [{"op":"add","path":"/world/weather","value":"snow"},{"op":"add","path":"/audio","value":{"music":true}}], "It is snowing now. The music is on now."],
  ["cat", "add a ghost and make it bigger", "R60+R45", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}},{"op":"replace","path":"/things/9/w","value":50},{"op":"replace","path":"/things/9/h","value":50},{"op":"replace","path":"/things/9/y","value":360}], "There is a new ghost. Ghost is bigger now."],
  ["cat", "make it a beach and add 3 coins", "R70+R29", [{"op":"add","path":"/world/scene","value":"beach"},{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c6","kind":"coin","shape":"coin","color":"gold","x":660,"y":374,"w":24,"h":24,"points":1}}], "It looks like a beach now. There are 3 new coins."],
  ["cat", "add a sign that says Hi and make it rain", "R67+R66", [{"op":"add","path":"/things/-","value":{"id":"g1","kind":"decor","shape":"sign","color":"cream","x":300,"y":362,"w":96,"h":48,"text":"Hi"}},{"op":"add","path":"/world/weather","value":"rain"}], "There is a new sign. It says \"Hi\". It is raining now."],
  ["cat", "turn the music on and make the jump sound higher", "R81+R83", [{"op":"add","path":"/audio","value":{"music":true}},{"op":"add","path":"/audio/pitch","value":{"jump":1.25}}], "The music is on now. The jump sound is higher now."],
  ["cat", "make it night and add stars at night", "R58+R66", [{"op":"replace","path":"/world/sky","value":"night"},{"op":"add","path":"/world/weather","value":"stars"}], "It is night now. It is full of stars now."],
  ["cat", "add a rabbit", "R60", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Bunny","shape":"bunny","color":"white","x":300,"y":370,"w":40,"h":40}}], "There is a new bunny."],
  ["cat", "add an elevator", "R64", [{"op":"add","path":"/things/-","value":{"id":"p3","kind":"platform","shape":"box","color":"grey","x":300,"y":300,"w":120,"h":20,"move":{"dx":0,"dy":-1,"range":120,"speed":60}}}], "There is a new lift. It moves."],
  ["cat", "add a gap", "R63", [{"op":"add","path":"/things/-","value":{"id":"h1","kind":"pit","shape":"box","color":"black","x":300,"y":410,"w":80,"h":40}}], "There is a new hole in the ground."],
  ["cat", "i want a ghost in the game", "R60", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new ghost."],
  ["cat", "add a ghost to my game", "R60", [{"op":"add","path":"/things/-","value":{"id":"b2","kind":"enemy","name":"Ghost","shape":"ghost","color":"white","x":300,"y":370,"w":40,"h":40,"move":{"dx":1,"dy":0,"range":120,"speed":60}}}], "There is a new ghost."],
  ["cat", "put a moon in", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"moon","color":"cream","x":100,"y":60,"w":48,"h":48}}], "There is a new moon."],
  ["cat", "could there be a snowman", "R60", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","name":"Snowman","shape":"snowman","color":"white","x":660,"y":346,"w":48,"h":64}}], "There is a new snowman."],
  ["cat", "i would like a crown", "R61", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"crown","color":"gold","x":300,"y":374,"w":32,"h":24,"points":5}}], "There is a new crown."],
  ["cat", "let there be a sun", "R62", [{"op":"add","path":"/things/-","value":{"id":"d3","kind":"decor","shape":"sun","color":"yellow","x":100,"y":60,"w":64,"h":64}}], "There is a new sun."],
  ["cat", "make it a jungle", "R70", [{"op":"add","path":"/world/scene","value":"forest"},{"op":"replace","path":"/world/ground","value":"green"}], "It looks like a forest now."],
  ["cat", "take us to the seaside", "R70", [{"op":"add","path":"/world/scene","value":"beach"}], "It looks like a beach now."],
  ["cat", "make it look like a town", "R70", [{"op":"add","path":"/world/scene","value":"city"},{"op":"replace","path":"/world/sky","value":"navy"},{"op":"replace","path":"/world/ground","value":"grey"}], "It looks like a city now."],
  ["cat", "set it in outer space", "R70", [{"op":"add","path":"/world/scene","value":"space"},{"op":"replace","path":"/world/sky","value":"night"},{"op":"replace","path":"/world/ground","value":"grey"}], "It looks like space now."],
  ["cat", "add a forest background", "R70", [{"op":"add","path":"/world/scene","value":"forest"},{"op":"replace","path":"/world/ground","value":"green"}], "It looks like a forest now."],
  ["cat", "make the weather rainy", "R66", [{"op":"add","path":"/world/weather","value":"rain"}], "It is raining now."],
  ["cat", "i want rain", "R66", [{"op":"add","path":"/world/weather","value":"rain"}], "It is raining now."],
  ["cat", "start to snow", "R66", [{"op":"add","path":"/world/weather","value":"snow"}], "It is snowing now."],
  ["cat", "be quiet", "R80", [{"op":"add","path":"/audio","value":{"on":false}}], "The sound is off now."],
  ["cat", "mute the sound", "R80", [{"op":"add","path":"/audio","value":{"on":false}}], "The sound is off now."],
  ["cat", "make the game quiet", "R80", [{"op":"add","path":"/audio","value":{"on":false}}], "The sound is off now."],
  ["cat", "i want music", "R81", [{"op":"add","path":"/audio","value":{"music":true}}], "The music is on now."],
  ["cat", "start the music", "R81", [{"op":"add","path":"/audio","value":{"music":true}}], "The music is on now."],
  ["cat", "play happy music", "R82", [{"op":"add","path":"/audio","value":{"music":true,"tune":"happy"}}], "The music is happy now."],
  ["cat", "play scary music", "R82", [{"op":"add","path":"/audio","value":{"music":true,"tune":"spooky"}}], "The music is spooky now."],
  ["cat", "i want a calm song", "R82", [{"op":"add","path":"/audio","value":{"music":true,"tune":"calm"}}], "The music is calm now."],
  ["cat", "make the hurt sound lower", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"hurt":0.75}}}], "The hurt sound is lower now."],
  ["cat", "make the win sound way higher", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"win":2}}}], "The win sound is higher now."],
  ["cat", "make the lose sound a bit lower", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"lose":0.9}}}], "The lose sound is lower now."],
  ["cat", "make the sounds lower", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"jump":0.75,"coin":0.75,"hurt":0.75,"win":0.75,"lose":0.75}}}], "The sounds are lower now."],
  ["cat", "make the jump sound as high as it can", "R83", [{"op":"add","path":"/audio","value":{"pitch":{"jump":2}}}], "The jump sound is higher now."],
  ["cat", "give me 9 lives", "R25", [{"op":"replace","path":"/hero/lives","value":9}], "Cat has 9 lives now."],
  ["cat", "start with 2 lives", "R25", [{"op":"replace","path":"/hero/lives","value":2}], "Cat has 2 lives now."],
  ["cat", "i need more lives", "R24", [{"op":"replace","path":"/hero/lives","value":4}], "Cat has 4 lives now."],
  ["cat", "give me an extra life", "R24", [{"op":"replace","path":"/hero/lives","value":4}], "Cat has 4 lives now."],
  ["cat", "take a life away", "R26", [{"op":"replace","path":"/hero/lives","value":2}], "Cat has 2 lives now."],
  ["cat", "low gravity", "R27", [{"op":"replace","path":"/world/gravity","value":1050}], "Things fall slower now."],
  ["cat", "more gravity", "R27", [{"op":"replace","path":"/world/gravity","value":1750}], "Things fall faster now."],
  ["cat", "make gravity weak", "R27", [{"op":"replace","path":"/world/gravity","value":1050}], "Things fall slower now."],
  ["cat", "turn up the gravity", "R27", [{"op":"replace","path":"/world/gravity","value":1750}], "Things fall faster now."],
  ["cat", "make it fall faster", "R27", [{"op":"replace","path":"/world/gravity","value":1750}], "Things fall faster now."],
  ["cat", "the blob is too fast", "R41", [{"op":"replace","path":"/things/5/move/speed","value":45}], "Blob is slower now."],
  ["cat", "the cat is too small", "R09", [{"op":"replace","path":"/hero/size","value":60},{"op":"replace","path":"/hero/y","value":350}], "Cat is bigger now."],
  ["cat", "the game is too easy", "R55", [{"op":"replace","path":"/things/5/move/speed","value":75},{"op":"replace","path":"/hero/lives","value":2}], "The game is harder now."],
  ["cat", "can the blob be red", "R15", [{"op":"replace","path":"/things/5/color","value":"red"}], "Blob is red now."],
  ["cat", "i want the blob to be bigger", "R45", [{"op":"replace","path":"/things/5/w","value":40},{"op":"replace","path":"/things/5/h","value":40},{"op":"replace","path":"/things/5/y","value":370}], "Blob is bigger now."],
  ["cat", "the blob should go faster", "R41", [{"op":"replace","path":"/things/5/move/speed","value":75}], "Blob is faster now."],
  ["cat", "make he bigger", "R09", [{"op":"replace","path":"/hero/size","value":60},{"op":"replace","path":"/hero/y","value":350}], "Cat is bigger now."],
  ["cat", "can he jump higher", "R01", [{"op":"replace","path":"/hero/jump","value":650}], "Cat jumps higher now."],
  ["cat", "can i have more coins", "R29", [{"op":"add","path":"/things/-","value":{"id":"c4","kind":"coin","shape":"coin","color":"gold","x":300,"y":374,"w":24,"h":24,"points":1}},{"op":"add","path":"/things/-","value":{"id":"c5","kind":"coin","shape":"coin","color":"gold","x":480,"y":374,"w":24,"h":24,"points":1}}], "There are 2 new coins."],
  ["cat", "collect 3 points to win", "R75", [{"op":"replace","path":"/rules/win","value":"score"},{"op":"add","path":"/rules/goal","value":3}], "You win with 3 points now."],
  ["cat", "you need 2 points to win", "R75", [{"op":"replace","path":"/rules/win","value":"score"},{"op":"add","path":"/rules/goal","value":2}], "You win with 2 points now."],
  ["cat", "first to 3 wins", "R75", [{"op":"replace","path":"/rules/win","value":"score"},{"op":"add","path":"/rules/goal","value":3}], "You win with 3 points now."],
  ["cat", "add a 10 second timer", "R72", [{"op":"add","path":"/rules/timer","value":10}], "You have 10 seconds now."],
  ["cat", "timer for 90 seconds", "R72", [{"op":"add","path":"/rules/timer","value":90}], "You have 90 seconds now."],
  ["cat", "we have 15 seconds to win", "R72", [{"op":"add","path":"/rules/timer","value":15}], "You have 15 seconds now."],
  ["cat", "when you win show Great job", "R53", [{"op":"replace","path":"/text/win","value":"Great job"}], "When you win it says \"Great job\" now."],
  ["cat", "if i lose write Too bad", "R54", [{"op":"replace","path":"/text/lose","value":"Too bad"}], "When you lose it says \"Too bad\" now."],
  ["cat", "make the game over message Game over", "R54", [{"op":"replace","path":"/text/lose","value":"Game over"}], "When you lose it says \"Game over\" now."],
  ["cat", "set the winning words to Yay", "R53", [{"op":"replace","path":"/text/win","value":"Yay"}], "When you win it says \"Yay\" now."],
  ["cat", "turn the blob into a ghost", "R20", [{"op":"replace","path":"/things/5/shape","value":"ghost"}], "Blob is a ghost now."],
  ["cat", "turn the tree into a house", "R20", [{"op":"replace","path":"/things/7/shape","value":"house"}], "The tree is a house now."],
  ["cat", "make the flag a rocket", "R20", [{"op":"replace","path":"/things/6/shape","value":"rocket"}], "The flag is a rocket now."],
  ["cat", "i want the sky to be pink", "R13", [{"op":"replace","path":"/world/sky","value":"pink"}], "The sky is pink now."],
  ["cat", "the cat should be purple", "R12", [{"op":"replace","path":"/hero/color","value":"purple"}], "Cat is purple now."],
];

// Sentences with two meanings: a question and the things the child can say back.
const REVIEWS: [kind: Kind, sentence: string, question: string, says: string[]][] = [
  ["cat", "make it snowy", "Do you want snow that falls, or a snow land?", ["make it snow","make it a snow land"]],
  ["cat", "make it winter", "Do you want snow that falls, or a snow land?", ["make it snow","make it a snow land"]],
  ["cat", "change the weather", "What weather do you want?", ["make it rain","make it snow","add stars at night","stop the weather"]],
  ["cat", "change the background", "Where should the game be?", ["make it a beach","make it a forest","put it in space","make it a city","make it a snow land"]],
  ["cat", "add a sign", "What should the sign say?", ["add a sign that says go this way","add a sign that says watch out","add a sign that says well done"]],
  ["cat", "make it snowy and add a ghost", "Do you want snow that falls, or a snow land?", ["make it snow","make it a snow land"]],
  ["cat", "add a timer", "How long should the timer be?", ["add a 30 second timer","add a 60 second timer","add a 2 minute timer"]],
  ["cat", "change the music", "Which music do you want?", ["play happy music","play calm music","play spooky music"]],
  ["runner", "make it faster", "What should go faster?", ["make dash faster","make the game faster"]],
  ["catcher", "make it faster", "What should go faster?", ["make pip faster","make the game faster"]],
  ["cat", "add a timmer", "How long should the timer be?", ["add a 30 second timer","add a 60 second timer","add a 2 minute timer"]],
];

// Sentences that change nothing, and the words that say why.
const NOTES: [kind: Kind, sentence: string, note: string, text: string][] = [
  ["cat", "stop the snow", "at-limit", "It is already like that."],
  ["cat", "no more rain", "at-limit", "It is already like that."],
  ["cat", "make it sunny", "at-limit", "It is already like that."],
  ["cat", "no background", "at-limit", "It is already like that."],
  ["cat", "no timer", "at-limit", "There is no timer in your game."],
  ["cat", "you win at 20 points", "at-limit", "There are only 3 points to get. Add more coins first."],
  ["cat", "only 1 blob", "at-limit", "It is already like that."],
  ["cat", "sound on", "at-limit", "It is already like that."],
  ["cat", "no music", "at-limit", "It is already like that."],
  ["space", "add a 20 second timer", "at-limit", "You win this game by lasting to the end. Say: make it last longer."],
  ["space", "add a timer", "at-limit", "You win this game by lasting to the end. Say: make it last longer."],
  ["cat", "make the sign say Hello", "at-limit", "There is no sign in your game. Say: add a sign that says hello."],
  ["cat", "turn off the rain", "at-limit", "It is already like that."],
  ["cat", "stop the music", "at-limit", "It is already like that."],
];

// Sentences the rules do not know: these go on to the model.
const UNKNOWN: [kind: Kind, sentence: string][] = [
  ["cat", "more time"],
  ["cat", "make the game faster"],
  ["runner", "make the timer longer"],
  ["cat", "make the coins hearts"],
];

describe('rule path, newer shapes: every example sentence', () => {
  it('holds at least 150 example sentences, each one once', () => {
    expect(TABLE.length).toBeGreaterThanOrEqual(150);
    expect(new Set(TABLE.map(([kind, sentence]) => `${kind}|${sentence}`)).size).toBe(TABLE.length);
  });

  it.each(TABLE)('%s: "%s" is %s', (kind, sentence, rule, patch, summary) => {
    const r = rulePath(sentence, start(kind));
    expect(r).not.toBeNull();
    expect(r?.note).toBeUndefined();
    expect(r?.ruleId).toBe(rule);
    expect(r?.patch).toEqual(patch);
    expect(r?.summary).toBe(summary);
  });

  it.each(TABLE)('%s: "%s" passes the patch check and stays in range', (kind, sentence) => {
    const game = start(kind);
    const r = rulePath(sentence, game);
    const checked = checkPatch(r?.patch, game, { maxOps: 80, drawings: [], validate: checkGame });
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
  });

  it('every summary is short and plain', () => {
    for (const [, sentence, , , summary] of TABLE) {
      expect(summary.length, sentence).toBeLessThanOrEqual(90);
      expect(summary, sentence).not.toMatch(/[\u2014\u2013{}]|\p{Extended_Pictographic}/u);
      expect(summary, sentence).toMatch(/[.!]$/u);
    }
  });
});

describe('rule path, newer shapes: a choice, never a guess', () => {
  it.each(REVIEWS)('%s: "%s" asks "%s"', (kind, sentence, question, says) => {
    const r = rulePath(sentence, start(kind));
    expect(r?.note).toBe('unclear');
    expect(r?.patch).toEqual([]);
    expect(r?.ruleId).toBe('R84');
    expect(r?.review?.question).toBe(question);
    expect(r?.review?.options.map((o) => o.say)).toEqual(says);
    expect(r?.childText).toContain(question);
    for (const say of says) expect(r?.childText).toContain(`"${say}"`);
  });

  it('every answer to a choice is a sentence the rules read without asking again', () => {
    for (const [kind, , , says] of REVIEWS) {
      for (const say of says) {
        const r = rulePath(say, start(kind));
        expect(r, say).not.toBeNull();
        expect(r?.review, say).toBeUndefined();
      }
    }
  });

  it('a choice has two to five buttons with short labels', () => {
    for (const [kind, sentence] of REVIEWS) {
      const options = rulePath(sentence, start(kind))?.review?.options ?? [];
      expect(options.length).toBeGreaterThanOrEqual(2);
      expect(options.length).toBeLessThanOrEqual(5);
      for (const o of options) expect(o.label.length).toBeLessThanOrEqual(24);
    }
  });

  it('"make it faster" is only a choice in a runner, a catcher or a bounce game, and only when "it" is new', () => {
    expect(rulePath('make it faster', start('cat'))?.patch).toEqual([rep('/hero/speed', 275)]);
    expect(rulePath('make it faster', start('bounce'))?.review).toBeDefined();
    expect(rulePath('make it faster', start('runner'), { lastTarget: 'hero' })?.patch).toEqual([rep('/hero/speed', 200)]);
    expect(rulePath('make it faster', start('runner'), { lastTarget: 's1' })?.review).toBeUndefined();
  });

  it('a choice stops a joined sentence: nothing is half done', () => {
    const r = rulePath('add a ghost and make it snowy', start('cat'));
    expect(r?.patch).toEqual([]);
    expect(r?.review?.options.length).toBe(2);
  });

  it('there is no second way for a choice', () => {
    const r = rulePath('make it snowy', start('cat'));
    expect(r && alternative(r, start('cat'))).toBeNull();
  });

  it('two signs and "make the sign say" is unclear, unless one was just talked about', () => {
    const game = after('cat', 'remove the tree', 'add a sign that says One', 'add a sign that says Two');
    const r = rulePath('make the sign say Three', game);
    expect(r?.note).toBe('unclear');
    expect(r?.childText).toBe('You have more than one sign. Take one away, or add a new sign.');
    expect(rulePath('make the sign say Three', game, { lastTarget: 'g2' })?.patch).toEqual([rep('/things/9/text', 'Three')]);
  });
});

describe('rule path, newer shapes: nothing to change', () => {
  it.each(NOTES)('%s: "%s" is the note %s', (kind, sentence, note, text) => {
    const r = rulePath(sentence, start(kind));
    expect(r?.note).toBe(note);
    expect(r?.patch).toEqual([]);
    expect(r?.childText).toBe(text);
  });

  it.each(UNKNOWN)('%s: "%s" goes on to the model', (kind, sentence) => {
    expect(rulePath(sentence, start(kind))).toBeNull();
  });

  it('a kind of game is never changed by a sentence', () => {
    for (const sentence of ['make it a runner game', 'turn it into a catcher', 'change the game to a bounce game']) {
      expect(rulePath(sentence, start('cat'))?.patch.some((op) => op.path === '/mode') ?? false).toBe(false);
    }
  });
});

describe('rule path, newer shapes: the shape table', () => {
  const NEW = RULE_SHAPES.filter((row) => Number(row.id.slice(1)) >= 60);

  it('holds R60 to R84, each with an example', () => {
    expect(NEW.map((row) => row.id)).toEqual(Array.from({ length: 25 }, (_, i) => `R${60 + i}`));
    for (const row of NEW) expect(row.example.length).toBeGreaterThan(3);
  });

  // The game each example is said to, when the cat game does not fit.
  const STATE: Record<string, () => Game> = {
    R65: () => start('bounce'),
    R68: () => after('cat', 'add a sign that says Hi'),
    R69: () => after('cat', 'make it snow'),
    R71: () => start('bounce'),
    R73: () => after('cat', 'add a 30 second timer'),
    R74: () => after('cat', 'add a 30 second timer'),
    R75: () => start('runner'),
    R78: () => start('runner'),
    R79: () => start('runner'),
  };

  it('every example gives the rule it stands for', () => {
    for (const row of NEW) {
      const game = (STATE[row.id] ?? (() => start('cat')))();
      const r = rulePath(row.example, game);
      expect(r, row.example).not.toBeNull();
      expect(r?.ruleId, row.example).toBe(row.id);
      if (row.id !== 'R84') {
        expect(r?.note, row.example).toBeUndefined();
        expect(checkGame(applyPatch(game, r?.patch ?? [])).ok, row.example).toBe(true);
      }
    }
  });

  it('every pattern row names where its values come from', () => {
    expect(SENTENCE_RULES_MORE.patterns.length).toBeGreaterThanOrEqual(70);
    for (const row of SENTENCE_RULES_MORE.patterns) expect(row.source, row.re).toMatch(/^the (kit|builder) spec section/u);
    for (const row of Object.values(SENTENCE_RULES_MORE.shapes)) expect(row.source).toMatch(/^the (kit|builder) spec section/u);
  });

  it('every word a child reads from this file is plain: no emojis, no long dashes', () => {
    const words = [
      ...Object.values(SENTENCE_RULES_MORE.texts),
      ...Object.values(SENTENCE_RULES_MORE.shapes).map((row) => row.summary),
      ...Object.values(SENTENCE_RULES_MORE.reviews).flatMap((row) => [row.question, ...row.options.flatMap((o) => [o.label, o.say])]),
    ];
    for (const text of words) {
      expect(text).not.toMatch(/[\u2014\u2013]|\p{Extended_Pictographic}/u);
      expect(text.length).toBeLessThanOrEqual(90);
    }
  });
});

describe('rule path, newer shapes: things in each kind of game', () => {
  it('in a runner new things start to the right of the hero and a baddie needs no walk', () => {
    const r = rulePath('add a ghost', start('runner'));
    const thing = r?.patch[0]?.value as { x: number; move?: unknown; kind: string };
    expect(thing.kind).toBe('enemy');
    expect(thing.x).toBeGreaterThan(start('runner').hero.x + 100);
    expect(thing.move).toBeUndefined();
  });

  it('in a catcher new things start near the top', () => {
    for (const sentence of ['add an apple', 'add a rock', 'add a spike']) {
      const thing = rulePath(sentence, start('catcher'))?.patch[0]?.value as { y: number };
      expect(thing.y, sentence).toBeLessThanOrEqual(130);
    }
  });

  it('a rock is scenery in a jump game and something to dodge in a runner or a catcher', () => {
    expect((rulePath('add a rock', start('cat'))?.patch[0]?.value as { kind: string }).kind).toBe('decor');
    expect((rulePath('add a rock', start('runner'))?.patch[0]?.value as { kind: string }).kind).toBe('enemy');
    expect((rulePath('add a rock', start('catcher'))?.patch[0]?.value as { kind: string }).kind).toBe('enemy');
  });

  it('in a bounce game "a ball" is one more ball to bounce and "a star" is one more to hit', () => {
    expect((rulePath('add a ball', start('bounce'))?.patch[0]?.value as { kind: string }).kind).toBe('bouncer');
    expect((rulePath('add a ball', start('cat'))?.patch[0]?.value as { kind: string }).kind).toBe('decor');
    expect((rulePath('add a star', start('bounce'))?.patch[0]?.value as { kind: string; points: number })).toMatchObject({ kind: 'coin', points: 1 });
  });

  it('a hole is never put under the hero or under a thing on the ground', () => {
    let game = start('cat');
    for (let i = 0; i < 12; i += 1) {
      const r = rulePath('add a hole', game);
      if (!r || r.note !== undefined) {
        expect(r?.note).toBe('no-room');
        break;
      }
      const pit = r.patch[0]?.value as { x: number; w: number };
      const mid = game.hero.x + game.hero.size / 2;
      expect(mid < pit.x || mid > pit.x + pit.w).toBe(true);
      for (const t of game.things) {
        if (t.kind !== 'pit' && t.y + t.h === 410) expect(t.x + t.w <= pit.x || t.x >= pit.x + pit.w, t.id).toBe(true);
      }
      game = applyPatch(game, r.patch);
      expect(checkGame(game).ok).toBe(true);
    }
  });

  it('"the hole" and "the ball" find the things of those kinds', () => {
    const holed = after('cat', 'add a hole');
    expect(rulePath('remove the hole', holed)?.patch).toEqual([rem('/things/9')]);
    expect(rulePath('make the hole wider', holed)?.patch).toEqual([rep('/things/9/w', 100)]);
    expect(rulePath('remove the ball', start('bounce'))?.patch).toEqual([rem('/things/0')]);
  });

  it('counting down stops at what the game is won with', () => {
    expect(rulePath('only 0 coins', start('maze'))?.note).toBe('needed');
    expect(rulePath('fewer stars', after('bounce', 'only 1 star'))?.note).toBe('needed');
    expect(rulePath('only 0 coins', start('cat'))?.patch).toEqual([rem('/things/4'), rem('/things/3'), rem('/things/2')]);
  });

  it('a run and jump game can not be won with more points than its coins give', () => {
    expect(rulePath('you win at 4 points', start('cat'))?.note).toBe('at-limit');
    const richer = after('cat', 'add a crown');
    expect(rulePath('you win at 8 points', richer)?.patch).toEqual([rep('/rules/win', 'score'), add('/rules/goal', 8)]);
  });
});

describe('rule path, newer shapes: words, spellings and lead-ins', () => {
  it('a misspelt noun is read as the noun', () => {
    for (const [wrong, right] of Object.entries(SENTENCE_RULES_MORE.misspellings)) {
      expect(wrong.includes(' '), wrong).toBe(false);
      expect(right.includes(' '), right).toBe(false);
    }
    expect(rulePath('add a robbot', start('cat'))?.patch).toEqual(rulePath('add a robot', start('cat'))?.patch);
    expect(rulePath('add two gosts', start('cat'))?.patch).toEqual(rulePath('add two ghosts', start('cat'))?.patch);
    expect(rulePath('make the platfroms blue', start('cat'))?.patch).toEqual(rulePath('make the platforms blue', start('cat'))?.patch);
  });

  it('a word that is a name in this game is left as it is', () => {
    const game = after('cat', 'call the cat Doggy');
    expect(rulePath('make doggy bigger', game)?.patch).toEqual([rep('/hero/size', 60), rep('/hero/y', 350)]);
    expect(rulePath('call the blob Kitty', start('cat'))?.patch).toEqual([rep('/things/5/name', 'Kitty')]);
  });

  it('number words: a couple is 2, a few is 3, several is 4, many and lots are 5', () => {
    const count = (sentence: string): number => rulePath(sentence, start('cat'))?.patch.length ?? 0;
    expect(count('add a couple of coins')).toBe(2);
    expect(count('add a few coins')).toBe(3);
    expect(count('add several coins')).toBe(4);
    expect(count('add many coins')).toBe(5);
    expect(count('add lots of coins')).toBe(5);
    expect(count('add loads of coins')).toBe(5);
    expect(count('add four more coins')).toBe(4);
    expect(count('add twenty one coins')).toBe(0);
  });

  it('"I want", "can", "should" and "too" sentences are read as the plain sentence', () => {
    const same = (a: string, b: string): void => expect(rulePath(a, start('cat'))?.patch, a).toEqual(rulePath(b, start('cat'))?.patch);
    same('i want the cat to jump higher', 'make the cat jump higher');
    same('can the cat jump higher', 'make the cat jump higher');
    same('the cat should jump higher', 'make the cat jump higher');
    same('i want the blob to be red', 'make the blob red');
    same('the cat is too big', 'make the cat smaller');
    same('maybe make the sky pink', 'make the sky pink');
    same('can she jump higher', 'make her jump higher');
  });

  it('the hero can be "me", "him", "her" or "my guy"', () => {
    for (const who of ['me', 'him', 'her', 'my guy', 'the player']) {
      expect(rulePath(`make ${who} bigger`, start('cat'))?.target, who).toBe('hero');
    }
  });

  it('a message keeps its capital letters, wherever it sits in the sentence', () => {
    expect(rulePath('say You Are The Best when I win', start('cat'))?.patch).toEqual([rep('/text/win', 'You Are The Best')]);
    expect(rulePath('add a sign that says Beware of the Blob', start('cat'))?.patch[0]?.value).toMatchObject({ text: 'Beware of the Blob' });
  });

  it('sign words that are too long, or that the filter refuses, are not written', () => {
    expect(rulePath('add a sign that says this is a very long sign that will not fit', start('cat'))).toBeNull();
    expect(rulePath('add a sign that says my name is Sam Smith', start('cat'))).toBeNull();
  });

  it('a second change after "and" is its own change, not part of the sign', () => {
    const r = rulePath('add a sign that says Hi and make it snow', start('cat'));
    expect(r?.ruleId).toBe('R67+R66');
    expect(r?.patch[0]?.value).toMatchObject({ text: 'Hi' });
  });

  it('sentences about other things still go to the right place in the sorter', () => {
    const ctx = { game: start('cat'), notebookWords: [], pairOpen: false } as unknown as Parameters<typeof sortSentence>[1];
    const sorted = (text: string): string => {
      const r = sortSentence(text, ctx);
      return r.kind === 'sorted' ? r.slots.as : r.kind;
    };
    expect(sorted('how far is the moon')).toBe('not-a-game-thing');
    expect(sorted('play a song')).toBe('not-a-game-thing');
    expect(sorted('add a moon')).toBe('change');
    expect(sorted('make it snow')).toBe('change');
  });
});

describe('rule path, newer shapes: stays inside the settings ranges', () => {
  const OVER: [kind: Kind, sentence: string][] = [
    ['runner', 'make the game faster'], ['runner', 'make the game way slower'], ['catcher', 'make things fall a lot faster'],
    ['bounce', 'make the ball slower'], ['cat', 'make the jump sound higher'], ['cat', 'make the sounds way lower'],
    ['cat', 'make gravity lower'], ['cat', 'more gravity'], ['runner', 'make it speed up faster'], ['cat', 'add a ghost'],
    ['cat', 'add a hole'], ['catcher', 'add 3 apples'], ['bounce', 'add a ball'], ['cat', 'add a sign that says Hi'],
    ['cat', 'add a lift'], ['runner', 'add a rock'], ['cat', 'add a house'],
  ];

  it.each(OVER)('%s: "%s" said over and over never leaves the ranges', (kind, sentence) => {
    let game = start(kind);
    let notes = 0;
    for (let i = 0; i < 40; i += 1) {
      const r = rulePath(sentence, game);
      expect(r).not.toBeNull();
      if (!r || r.note !== undefined) {
        notes += 1;
        continue;
      }
      game = applyPatch(game, r.patch);
      const checked = checkGame(game);
      expect(checked.ok, JSON.stringify(checked)).toBe(true);
    }
    expect(notes).toBeGreaterThan(0);
  });

  it('a timer is held between 5 and 600 seconds', () => {
    expect(rulePath('add a 1 second timer', start('cat'))?.patch).toEqual([add('/rules/timer', 5)]);
    expect(rulePath('add a 20 minute timer', start('cat'))?.patch).toEqual([add('/rules/timer', 600)]);
    const timed = after('cat', 'add a 30 second timer');
    expect(rulePath('more time', timed)?.patch).toEqual([rep('/rules/timer', 38)]);
    expect(rulePath('less time', timed)?.patch).toEqual([rep('/rules/timer', 23)]);
    expect(rulePath('add a 30 second timer', timed)?.note).toBe('at-limit');
    expect(rulePath('no timer', timed)?.patch).toEqual([rem('/rules/timer')]);
  });

  it('a goal is held between 1 and 999', () => {
    expect(rulePath('you win at 5000 points', start('runner'))?.patch).toEqual([rep('/rules/goal', 999)]);
  });

  it('sound: one setting turns it all off, and music needs the sound', () => {
    const quiet = after('cat', 'no sound');
    expect(quiet.audio).toEqual({ on: false });
    expect(rulePath('no sound', quiet)?.note).toBe('at-limit');
    expect(rulePath('turn the music on', quiet)?.patch).toEqual([rep('/audio/on', true), add('/audio/music', true)]);
    expect(rulePath('turn the sound on', quiet)?.patch).toEqual([rep('/audio/on', true)]);
    const pitched = after('cat', 'make the jump sound higher', 'make the jump sound higher');
    expect(pitched.audio).toEqual({ pitch: { jump: 1.56 } });
    expect(rulePath('make the coin sound lower', pitched)?.patch).toEqual([add('/audio/pitch/coin', 0.75)]);
  });

  it('weather and scenes can be changed and taken away again', () => {
    const snowy = after('cat', 'make it snow');
    expect(rulePath('make it rain', snowy)?.patch).toEqual([rep('/world/weather', 'rain')]);
    expect(rulePath('make it snow', snowy)?.note).toBe('at-limit');
    expect(rulePath('stop the snow', snowy)?.patch).toEqual([rem('/world/weather')]);
    const beach = after('cat', 'make it a beach');
    expect(rulePath('no background', beach)?.patch).toEqual([rem('/world/scene')]);
    expect(rulePath('make it a beach', beach)?.note).toBe('at-limit');
  });

  it('the second way: one strength up for pace and pitch, none for weather or a timer', () => {
    const faster = rulePath('make the game faster', start('runner'));
    expect(faster && alternative(faster, start('runner'))?.patch).toEqual([rep('/world/pace', 300)]);
    const higher = rulePath('make the jump sound higher', start('cat'));
    expect(higher && alternative(higher, start('cat'))?.patch).toEqual([add('/audio', { pitch: { jump: 1.5 } })]);
    const snow = rulePath('make it snow', start('cat'));
    expect(snow && alternative(snow, start('cat'))).toBeNull();
  });
});

describe('the settings check knows the newer settings', () => {
  it.each(['cat', 'space', 'maze', 'runner', 'catcher', 'bounce'] as Kind[])('the %s starter game passes', (kind) => {
    expect(checkGame(start(kind))).toMatchObject({ ok: true });
  });

  it('refuses values outside the ranges', () => {
    const bad = (change: (g: any) => void): boolean => {
      const game: any = start('runner');
      change(game);
      return checkGame(game).ok;
    };
    expect(bad((g) => { g.mode = 'racing'; })).toBe(false);
    expect(bad((g) => { g.world.weather = 'fog'; })).toBe(false);
    expect(bad((g) => { g.world.scene = 'moon'; })).toBe(false);
    expect(bad((g) => { g.world.pace = 601; })).toBe(false);
    expect(bad((g) => { g.world.grow = -1; })).toBe(false);
    expect(bad((g) => { g.rules.goal = 0; })).toBe(false);
    expect(bad((g) => { g.rules.goal = 2.5; })).toBe(false);
    expect(bad((g) => { g.rules.timer = 4; })).toBe(false);
    expect(bad((g) => { g.audio = { pitch: { jump: 3 } }; })).toBe(false);
    expect(bad((g) => { g.audio = { pitch: { burp: 1 } }; })).toBe(false);
    expect(bad((g) => { g.audio = { tune: 'loud' }; })).toBe(false);
    expect(bad((g) => { g.audio = { on: 'yes' }; })).toBe(false);
    expect(bad((g) => { g.things[0].text = 'x'.repeat(25); })).toBe(false);
    expect(bad((g) => { g.things[0].shape = 'unicorn'; })).toBe(false);
    expect(bad((g) => { g.things[0].kind = 'lava'; })).toBe(false);
    expect(bad(() => {})).toBe(true);
  });
});
