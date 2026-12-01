// Readable passwords such as "maple-harbor-quiet-47": easy to read out over
// the phone or type from a text message. The password is friction against a
// casual upload, not a secret from the recipient, who is given it.

const WORDS = (
  'acorn amber anchor apple apron arch arrow aspen atlas autumn badge bagel ' +
  'baker bamboo banjo barn basil basket beacon beach bear beaver bell berry ' +
  'birch biscuit blanket blossom boat bonnet branch brass bread breeze brick ' +
  'bridge brook bucket butter button cabin cactus camel candle canoe canvas ' +
  'canyon carbon cargo carpet castle cedar cello chalk channel cherry chess ' +
  'cider circle citrus clover cobalt cocoa comet copper coral cotton cradle ' +
  'crane crater crayon cricket crystal cypress daisy delta denim desert dial ' +
  'dolphin domino dove dragon drum eagle easel echo elbow elm ember engine ' +
  'falcon fable feather fern ferry fiddle field fig flag flint flute forest ' +
  'fossil fountain fox garden garnet gazebo ginger glacier globe granite grape ' +
  'gravel harbor harvest hazel heron hickory honey horizon husky iceberg indigo ' +
  'iris island ivory jacket jade jasmine jetty juniper kettle kiwi koala ladder ' +
  'lagoon lantern larch lemon lily linen lion lobster locket lotus lunar magnet ' +
  'mango maple marble meadow melon meteor mint mirror moose mosaic moss mountain ' +
  'muffin nectar nickel noble nutmeg oak oasis ocean olive onyx orbit orchard ' +
  'otter oyster paddle palm panda paper parrot pebble pecan pelican pepper ' +
  'piano pickle pillow pine planet plum pocket pond poppy prairie pretzel ' +
  'puffin pumpkin quail quarry quartz quiet quill rabbit radish rain raven ' +
  'reef ribbon river robin rocket rose saddle saffron sage salmon sand sapphire ' +
  'scarf shadow shell silver sketch sled slate snow sparrow spruce squash ' +
  'star stone storm summit sunset swan tango teacup thistle thunder tiger ' +
  'timber topaz tower trail tulip tundra turtle umber valley velvet violet ' +
  'walnut walrus willow window winter wolf yarrow zebra zephyr'
).split(' ');

function pick(n) {
  // Rejection sampling, so every value is equally likely.
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

export function newPassword() {
  const words = [WORDS[pick(WORDS.length)], WORDS[pick(WORDS.length)], WORDS[pick(WORDS.length)]];
  return `${words.join('-')}-${10 + pick(90)}`;
}
