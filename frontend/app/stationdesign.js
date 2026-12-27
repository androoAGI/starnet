/* frontend/app/stationdesign.js — HOW A ROOM IS COMPOSED, AND HOW A DESIGN IS JUDGED (2026-11-01).

   Andrew: "better judgement of building, better design capability … prompt gorgeous amazing starnet stations". The renders of
   the older dresser showed the art was never the problem: every room stood a feature wall and one centred cluster on a big
   empty floor, pieces floated alone, papers lay on bare deck, and the only light was the ceiling's.

   Pure, zero-dep, UMD (node tests + the browser). Two halves:
   - COMPOSE: furniture arrives in VIGNETTES, groups that read as one place to be (a sofa on its rug with lamps at its ends, a
     card table with its chairs), never one by one. A room is a back wall with a rhythm, a hero vignette, then the largest
     empty floor is filled again and again, mirrored across the room when the twin fits, until the floor reads as lived in;
     then corners, real light sources in the dark places, and a floor inlay.
   - CRITIQUE: what a designer would say about any floor, on a copy, before anything is built: numbers plus findings that name
     the tile and the fix. It judges; it never refuses. A design call belongs to the model and the Commander. */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.StationDesign = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* VIGNETTES: [type, x, y, facing?], y grows toward the room's front. A chair west of its table faces 3, east of it 1, north
     of it 0, south of it 2. What stands on a table shares the table's tile and comes after it. Only cosmetic pieces, except
     where a style already brings that equipment (its `about` says so, and the card names it). */
  const V = {
    sofa_set: { w: 9, h: 5, p: [['rug_large', 2, 0], ['lowtable', 3, 2], ['mug', 3, 2], ['bookstack', 5, 2], ['couch', 2, 4], ['recliner_r', 1, 2], ['recliner', 7, 2], ['sidetable', 1, 4], ['lavalamp', 1, 4], ['sidetable', 7, 4], ['plasmaglobe', 7, 4]] },
    snug_sofa: { w: 7, h: 4, p: [['rug', 1, 0], ['loungetable', 2, 1], ['mug', 2, 1], ['couch', 1, 3], ['sidetable', 0, 3], ['lavalamp', 0, 3], ['sidetable', 6, 3], ['radio', 6, 3]] },
    reading_pair: { pair: true, w: 4, h: 3, p: [['rug_small', 0, 0], ['brass_floorlamp', 0, 0], ['reading_chair', 1, 1], ['sidetable', 2, 1], ['bookstack', 2, 1], ['tallplant', 0, 2]] },
    beanbag_pit: { w: 6, h: 3, p: [['rug', 1, 0], ['beanbag', 1, 1], ['loungetable', 2, 1], ['figurine', 2, 1], ['beanbag', 4, 1], ['beanbag', 2, 0]] },
    bar_nook: { w: 6, h: 2, wall: true, p: [['quarters_minifridge', 0, 0], ['bar', 1, 0], ['coffee', 5, 0], ['stool', 2, 1], ['stool', 3, 1]] },
    card_table: { w: 6, h: 4, p: [['pokertable', 1, 1], ['chair', 2, 0, 0], ['chair', 3, 0, 0], ['chair', 0, 1, 3], ['chair', 5, 1, 1], ['chair', 2, 3, 2], ['chair', 3, 3, 2]] },
    pool_table: { w: 8, h: 5, p: [['rug_large', 1, 0], ['quarters_pooltable', 1, 1], ['stool', 6, 1], ['stool', 6, 2], ['stool', 2, 4]] },
    dj_corner: { w: 6, h: 3, wall: true, p: [['speaker', 0, 0], ['djbooth', 1, 0], ['speaker', 5, 0], ['gigs_amp', 0, 1]] },
    cafe_four: { pair: true, repeat: true, w: 5, h: 2, p: [['dinerchair', 0, 0, 3], ['dinertable', 1, 0], ['dinerchair', 4, 0, 1], ['dinerchair', 0, 1, 3], ['dinerchair', 4, 1, 1]] },
    cafe_round: { repeat: true, w: 4, h: 1, p: [['dinerchair', 0, 0, 3], ['industrial_roundtable', 1, 0], ['mug', 1, 0], ['dinerchair', 3, 0, 1]] },
    // (casual rooms as his reference rooms, 2026-11-28: a main group big enough to hold the floor, units that stand in a corner)
    dining_hall: { w: 10, h: 5, p: [['dinerchair', 0, 0, 3], ['mess_table', 1, 0], ['dinerchair', 4, 0, 1], ['dinerchair', 0, 1, 3], ['dinerchair', 4, 1, 1], ['dinerchair', 5, 0, 3], ['mess_table', 6, 0], ['dinerchair', 9, 0, 1], ['dinerchair', 5, 1, 3], ['dinerchair', 9, 1, 1], ['dinerchair', 0, 3, 3], ['mess_table', 1, 3], ['dinerchair', 4, 3, 1], ['dinerchair', 0, 4, 3], ['dinerchair', 4, 4, 1], ['dinerchair', 5, 3, 3], ['mess_table', 6, 3], ['dinerchair', 9, 3, 1], ['dinerchair', 5, 4, 3], ['dinerchair', 9, 4, 1]] },
    cafe_corner: { pair: true, w: 4, h: 2, p: [['dinerchair', 0, 0, 3], ['industrial_roundtable', 1, 0], ['desklamp', 1, 0], ['mug', 2, 0], ['dinerchair', 3, 0, 1], ['tallplant', 0, 1]] },
    writing_desk: { pair: true, w: 4, h: 2, p: [['slim_locker', 0, 0], ['study_desk', 1, 0], ['stool', 1, 1], ['tallplant', 3, 0]] },
    booth_nook: { pair: true, w: 3, h: 3, p: [['booth', 0, 0, 3], ['loungetable', 1, 0, 3], ['mug', 1, 0], ['booth', 2, 0, 1], ['tallplant', 2, 2]] },
    quarters_commons: { w: 7, h: 5, p: [['rug_large', 1, 0], ['dinerchair', 2, 0, 0], ['dinerchair', 4, 0, 0], ['dinertable', 2, 1], ['sidetable', 3, 4], ['radio', 3, 4], ['dinerchair', 1, 1, 3], ['dinerchair', 1, 2, 3], ['dinerchair', 5, 1, 1], ['dinerchair', 5, 2, 1], ['beanbag', 2, 4], ['beanbag', 4, 4]] },
    booth_pair: { pair: true, w: 3, h: 2, wall: true, p: [['booth', 0, 0, 3], ['loungetable', 1, 0, 3], ['mug', 1, 0], ['booth', 2, 0, 1]] },
    study_table: { w: 9, h: 5, p: [['rug_large', 2, 0], ['chair', 2, 1, 0], ['chair', 4, 1, 0], ['chair', 6, 1, 0], ['longtable', 2, 2], ['desklamp', 2, 2], ['bookstack', 3, 2], ['longtable', 5, 2], ['research_papers', 5, 2], ['desklamp', 7, 2], ['chair', 2, 3, 2], ['chair', 4, 3, 2], ['chair', 6, 3, 2]] },
    telescope_nook: { w: 4, h: 2, p: [['telescope_r', 0, 0], ['loungetable', 2, 0], ['modelship', 2, 0], ['sidetable', 1, 1], ['bookstack', 1, 1]] },
    archive_table: { w: 5, h: 2, p: [['arc_microfiche', 0, 0], ['longtable', 2, 0], ['bookstack', 2, 0], ['desklamp', 4, 0], ['chair', 3, 1, 2]] },
    bunk_bay: { repeat: true, w: 8, h: 3, wall: true, p: [['bunk', 0, 0], ['sidetable', 2, 0], ['lavalamp', 2, 0], ['bunk', 3, 0], ['quarters_lockerbank', 5, 2]] },
    cryo_row: { pair: true, w: 5, h: 2, wall: true, p: [['cryopod', 0, 0], ['terrarium', 1, 0], ['cryopod', 2, 0], ['industrial_servicecab', 4, 0]] },
    rest_corner: { w: 6, h: 3, p: [['rug_small', 1, 0], ['beanbag', 1, 1], ['guitar', 3, 0], ['sidetable', 3, 1], ['radio', 3, 1], ['recliner', 4, 1]] },
    koi_court: { w: 8, h: 5, p: [['industrial_bench', 0, 0], ['industrial_bench', 5, 0], ['monstera', 3, 0], ['monstera', 4, 0], ['fishtank', 3, 2], ['terrarium', 2, 2], ['terrarium', 5, 2], ['industrial_bench', 2, 4], ['tallplant', 0, 3], ['tallplant', 7, 3]] },
    plant_bed: { pair: true, repeat: true, w: 5, h: 2, p: [['industrial_planter', 0, 0], ['monstera', 2, 0], ['industrial_planter', 3, 0], ['plant', 2, 1]] },
    grove: { pair: true, w: 4, h: 3, p: [['tallplant', 0, 0], ['monstera', 1, 0], ['tallplant', 3, 0], ['monstera', 0, 1], ['plant', 3, 1], ['industrial_bench', 1, 2]] },
    desk_row: { w: 12, h: 3, p: [['desk', 0, 0], ['plant', 3, 0], ['desk', 4, 0], ['plant', 7, 0], ['desk', 8, 0], ['plant', 11, 0]] },
    huddle: { pair: true, w: 4, h: 3, p: [['chair', 1, 0, 0], ['industrial_roundtable', 1, 1], ['mug', 1, 1], ['chair', 0, 1, 3], ['chair', 3, 1, 1], ['chair', 2, 2, 2]] },
    file_wall: { w: 6, h: 1, wall: true, p: [['industrial_drawerbank', 0, 0], ['industrial_drawerbank', 3, 0]] },
    boardroom: { w: 11, h: 4, p: [['chair', 2, 0, 0], ['chair', 4, 0, 0], ['chair', 6, 0, 0], ['chair', 8, 0, 0], ['chair', 0, 1, 3], ['longtable', 1, 1], ['mug', 1, 1], ['longtable', 4, 1], ['research_papers', 4, 1], ['longtable', 7, 1], ['desklamp', 9, 1], ['chair', 10, 1, 1], ['chair', 2, 2, 2], ['chair', 4, 2, 2], ['chair', 6, 2, 2], ['chair', 8, 2, 2]] },
    war_table: { w: 7, h: 4, p: [['wartable', 1, 1], ['podchair', 2, 0, 0], ['podchair', 4, 0, 0], ['podchair', 0, 1, 3], ['podchair', 6, 1, 1], ['podchair', 2, 3, 2], ['podchair', 4, 3, 2]] },
    exhibit_hall: { w: 9, h: 5, p: [['rug_large', 2, 0], ['terrarium', 3, 2], ['fishtank', 4, 2], ['terrarium', 6, 2], ['sidetable', 0, 2], ['modelship', 0, 2], ['sidetable', 8, 2], ['plasmaglobe', 8, 2], ['industrial_bench', 3, 4]] },
    display_case: { pair: true, w: 4, h: 2, p: [['sidetable', 0, 0], ['figurine', 0, 0], ['terrarium', 1, 0], ['sidetable', 2, 0], ['modelship', 2, 0], ['brass_floorlamp', 3, 0]] },
    coffee_point: { w: 3, h: 2, wall: true, p: [['quarters_minifridge', 0, 0], ['coffee', 1, 0], ['quarters_vending', 2, 0]] },
    holo_core: { w: 6, h: 4, p: [['holotable', 1, 1], ['podchair', 2, 0, 0], ['podchair', 0, 1, 3], ['podchair', 5, 1, 1], ['podchair', 3, 3, 2]] },
    lab_bench: { w: 8, h: 3, p: [['desk', 0, 0], ['longtable', 4, 0], ['research_papers', 4, 0], ['deskterminal', 6, 0], ['research_samplecart', 4, 1], ['tube', 0, 2]] },
    specimen_row: { pair: true, w: 6, h: 2, wall: true, p: [['incubator', 0, 0], ['research_corelens', 1, 0], ['tube', 2, 0], ['research_trendpillar', 4, 0], ['incubator', 5, 0]] },
    sample_station: { pair: true, w: 5, h: 2, p: [['research_samplecart', 0, 0], ['longtable', 2, 0], ['mug', 2, 0], ['research_papers', 3, 0], ['stool', 3, 1]] },
    desk_nook: { w: 5, h: 3, p: [['desk', 0, 0], ['research_samplecart', 3, 0]] },
    console_nook: { w: 5, h: 3, p: [['consoleL', 0, 0], ['screens', 3, 0]] },
    bench_nook: { w: 5, h: 2, p: [['bench', 0, 0], ['industrial_toolcaddy', 4, 0]] },
    fab_bay: { w: 10, h: 4, p: [['hazardpad', 0, 2], ['hazardpad', 7, 2], ['fabricator', 3, 0], ['workbench', 0, 0], ['toolbox', 2, 0], ['industrial_toolcaddy', 7, 0], ['industrial_supplycart', 8, 0], ['steamvent', 3, 3]] },
    forge: { w: 6, h: 2, wall: true, p: [['etsy_kiln', 0, 0], ['etsy_dyevat', 2, 0], ['treasury_token_furnace', 4, 0], ['industrial_toolcaddy', 5, 0]] },
    parts_row: { pair: true, w: 7, h: 2, p: [['crate', 0, 0], ['boxes', 2, 0], ['gigs_partsbin', 4, 0], ['boxes', 0, 1], ['crt_pile', 6, 0]] },
    ops_row: { repeat: true, w: 8, h: 3, p: [['consoleL', 0, 0], ['consoleL', 5, 0], ['industrial_cabletray', 2, 2], ['cablerun', 5, 2]] },
    tactical: { w: 9, h: 6, p: [['bridge_tacticaltable', 1, 1], ['podchair', 3, 0, 0], ['podchair', 5, 0, 0], ['podchair', 0, 2, 3], ['podchair', 8, 2, 1], ['podchair', 3, 5, 2], ['podchair', 5, 5, 2]] },
    signal_rack: { w: 5, h: 2, wall: true, p: [['bridge_dispatch_pylon', 0, 0], ['arc_microfiche', 1, 0], ['bridge_orderqueue', 3, 0]] },
    lift_mat: { w: 9, h: 5, p: [['rug_large', 2, 0], ['benchpress', 3, 1], ['benchpress', 3, 3], ['plate_tree', 0, 2], ['plate_tree', 8, 2]] },
    bag_row: { pair: true, w: 5, h: 2, wall: true, p: [['punchbag', 0, 0], ['tallplant', 2, 0], ['punchbag', 4, 0]] },
    spar_ring: { w: 6, h: 4, p: [['rug', 1, 0], ['punchbag_r', 0, 0], ['punchbag', 5, 0], ['stool', 2, 3], ['stool', 3, 3]] },
    pallet_row: { repeat: true, w: 9, h: 3, p: [['crate', 0, 0], ['goldcrate', 2, 0], ['crate', 4, 0], ['boxes', 7, 0], ['boxes', 0, 2], ['crate', 2, 2], ['boxes', 4, 2], ['goldcrate', 7, 2]] },
    locker_block: { w: 6, h: 2, wall: true, p: [['industrial_locker', 0, 0], ['industrial_locker', 2, 0], ['rackV', 4, 0], ['rackV', 5, 0]] },
    supply_cart: { pair: true, w: 4, h: 2, p: [['industrial_supplycart', 0, 0], ['boxes', 2, 0], ['hazardpad', 0, 1]] },
    /* MORE PLACES TO BE (2026-11-23, Andrew: "More room variety"). Counted over every style in three sizes, the plants-and-bench
       grove stood in 71 of 126 rooms: gyms, labs, comms rooms and arcades all ended in the same two bushes and a bench, because a
       style had two or three floor groups of its own and everything after them was the grove. These are floor groups (no wall
       behind them needed) made of painted pieces no room used: each belongs to a few styles, never to all of them. */
    glass_bench: { w: 5, h: 3, p: [['rug_small', 1, 0], ['industrial_bench', 1, 0], ['glasstable', 1, 1], ['bookstack', 1, 1], ['mug', 3, 1], ['beanbag', 0, 1], ['beanbag', 4, 1]] },
    music_corner: { w: 4, h: 3, p: [['rug_small', 0, 0], ['gigs_amp', 0, 0], ['guitar', 1, 0], ['speaker', 3, 0], ['stool', 1, 1], ['beanbag', 3, 2]] },
    pet_corner: { w: 4, h: 3, p: [['rug_small', 0, 0], ['beanbag', 0, 0], ['beanbag', 2, 0], ['holopet', 1, 1], ['sidetable', 3, 1], ['radio', 3, 1]] },
    easel_corner: { w: 5, h: 3, p: [['sidetable', 0, 1], ['figurine', 0, 1], ['easel', 1, 0], ['stool', 2, 2], ['tallplant', 4, 0]] },
    photo_set: { w: 5, h: 3, p: [['rug_small', 1, 0], ['camerarig', 0, 0], ['stool', 2, 1], ['camerarig_r', 4, 0]] },
    spectators: { pair: true, w: 5, h: 2, p: [['sidetable', 0, 0], ['mug', 0, 0], ['industrial_bench', 1, 0], ['speaker', 4, 0]] },
    break_bench: { pair: true, w: 5, h: 2, p: [['industrial_partition', 1, 0], ['sidetable', 0, 1], ['desklamp', 0, 1], ['industrial_bench', 1, 1], ['sidetable', 4, 1], ['mug', 4, 1]] },
    briefing_stand: { w: 4, h: 3, p: [['war_pivotpanel', 1, 0], ['chair', 0, 2, 2], ['chair', 1, 2, 2], ['chair', 2, 2, 2], ['chair', 3, 2, 2]] },
    intel_island: { w: 6, h: 2, p: [['comms_inbox', 0, 0], ['war_pivotpanel', 2, 0], ['war_threatcore', 5, 0], ['stool', 2, 1], ['stool', 3, 1]] },
    mail_bay: { w: 5, h: 2, p: [['pub_mailpod', 0, 0], ['pub_outboundchute', 2, 0], ['comms_inbox', 3, 0], ['boxes', 0, 1]] },
    packing_line: { w: 6, h: 2, p: [['hazardpad', 2, 0], ['pub_publishpress', 0, 0], ['boxes', 2, 1], ['etsy_packbot', 4, 0]] },
    sorting_line: { pair: true, w: 6, h: 2, p: [['hazardpad', 0, 1], ['hazardpad', 4, 1], ['treasury_coinsorter', 0, 0], ['boxes', 2, 0], ['crate', 4, 0]] },
    thread_store: { w: 5, h: 2, p: [['etsy_threadrack', 0, 0], ['industrial_toolcaddy', 2, 0], ['etsy_threadrack', 3, 0], ['stool', 2, 1]] },
    salvage_heap: { pair: true, w: 4, h: 2, p: [['cablerun', 1, 1], ['crt_pile', 0, 0], ['crt_pile', 1, 0], ['gigs_partsbin', 2, 0], ['toolbox', 0, 1]] },
    cold_store: { w: 6, h: 3, p: [['industrial_floorvent', 2, 1], ['tank', 0, 0], ['tube', 2, 0], ['tank', 4, 0], ['research_samplecart', 2, 2]] },
    culture_table: { pair: true, w: 4, h: 2, p: [['terrarium', 0, 0], ['longtable', 1, 0], ['research_papers', 1, 0], ['deskterminal', 3, 0], ['stool', 2, 1]] },
    cooldown: { w: 5, h: 3, p: [['rug_small', 1, 0], ['sidetable', 0, 1], ['radio', 0, 1], ['industrial_bench', 1, 1], ['sidetable', 4, 1], ['mug', 4, 1]] },
    locker_bench: { pair: true, w: 3, h: 3, p: [['quarters_lockerbank', 0, 0], ['industrial_bench', 0, 2]] },
    weights_pair: { w: 7, h: 2, p: [['benchpress', 0, 0], ['sidetable', 3, 0], ['radio', 3, 0], ['benchpress_r', 4, 0], ['stool', 3, 1]] },
    potting_bench: { pair: true, w: 5, h: 2, p: [['tallplant', 0, 0], ['longtable', 1, 0], ['plant', 1, 0], ['toolbox', 3, 0], ['monstera', 4, 0], ['stool', 2, 1]] },
    /* THE DENSE STANDARD (2026-11-24, Andrew, with four reference rooms: "the new standard and only acceptable standard ... GORGEOUS
       dense stations like this"). Groups of the thirty-six pieces added for it: a med bay, a robot cell, machine rows, shelving on
       the walls, a real garden. Like every group here they are decoration: none gives a room a capability. */
    culture_core: { w: 7, h: 3, p: [['incubator', 0, 0], ['vat', 2, 0], ['incubator', 6, 0], ['control_pedestal', 1, 2], ['control_pedestal', 5, 2], ['lowtable', 2, 2], ['microscope', 2, 2], ['vial_rack', 4, 2]] },
    hydro_core: { w: 7, h: 4, p: [['hydro_bed', 0, 0], ['hydro_bed', 4, 0], ['brassica_bed', 0, 2], ['grow_bed', 5, 2], ['atmo_analyzer', 3, 3]] },
    orrery_core: { w: 6, h: 4, p: [['orrery', 2, 1], ['podchair', 3, 0, 0], ['podchair', 1, 2, 3], ['podchair', 4, 2, 1], ['podchair', 2, 3, 2], ['sidetable', 0, 2], ['bookstack', 0, 2], ['sidetable', 5, 2], ['desklamp', 5, 2]] },
    med_bay: { pair: true, w: 3, h: 2, p: [['medbed', 0, 0], ['monitor_stand', 2, 0]] },
    // the reference lab's own units (2026-11-27): its desk at the front wall, and its side wall lined from the back corner down
    lab_desk: { pair: true, w: 5, h: 2, p: [['microscope_bench', 0, 0], ['desk', 2, 0]] },
    lab_col_back: { w: 2, h: 3, p: [['grow_tower', 0, 0], ['research_samplecart', 0, 2]] },
    lab_col_mid: { w: 1, h: 2, p: [['industrial_servicecab', 0, 0]] },
    // ...and every other style's side column: a unit right under the back corner, then the next hard against it
    ws_col_back: { w: 2, h: 2, p: [['cable_reel', 0, 0], ['gas_cylinders', 1, 0], ['tool_chest', 1, 1]] },
    ws_col_mid: { w: 1, h: 2, p: [['rackV', 0, 0]] },
    st_col_back: { w: 1, h: 2, p: [['pick_shelf', 0, 0]] },
    st_col_mid: { w: 1, h: 2, p: [['pick_shelf', 0, 0]] },
    cm_col_back: { w: 1, h: 2, p: [['patch_panel', 0, 0], ['receiver_cabinet', 0, 1]] },
    cm_col_mid: { w: 1, h: 2, p: [['war_intelcab', 0, 0]] },
    gym_col_back: { w: 2, h: 2, p: [['water_cooler', 0, 0], ['towel_cubby', 0, 1]] },
    gym_col_mid: { w: 1, h: 2, p: [['quarters_vending', 0, 0]] },
    gd_col_back: { w: 2, h: 3, p: [['monstera', 0, 0], ['grow_bed', 0, 1]] },
    gd_col_mid: { w: 2, h: 2, p: [['brassica_bed', 0, 0]] },
    // (a column's first row keeps its inner tile open: the back corner piece above it is walked up to from there)
    q_col_back: { w: 2, h: 2, p: [['crew_cot', 0, 0], ['sidetable', 1, 1], ['bookstack', 1, 1]] },
    q_col_mid: { w: 1, h: 2, p: [['crew_cot', 0, 0]] },
    lg_col_back: { w: 2, h: 2, p: [['record_shelf', 0, 0], ['guitar', 1, 1]] },
    lg_col_mid: { w: 2, h: 1, p: [['record_shelf', 0, 0]] },
    // (front-facing shelves only on a side wall: the oak bookcase was painted side-on and drew sheared, Andrew 12-02)
    lib_col_back: { w: 1, h: 2, p: [['archive_shelf', 0, 0], ['card_catalog_tall', 0, 1]] },
    lib_col_mid: { w: 1, h: 2, p: [['binder_shelf', 0, 0]] },
    cafe_col_back: { w: 3, h: 2, p: [['booth', 0, 0, 3], ['loungetable', 1, 0, 3], ['mug', 1, 0], ['booth', 2, 0, 1]] },
    cafe_col_mid: { w: 1, h: 2, p: [['tallplant', 0, 0], ['quarters_minifridge', 0, 1]] },
    work_col_back: { w: 2, h: 2, p: [['industrial_locker', 0, 0], ['monitor_stand', 0, 1]] },
    work_col_mid: { w: 1, h: 2, p: [['rackV', 0, 0]] },
    games_col_back: { w: 2, h: 3, p: [['cue_rack', 0, 0], ['drinks_counter', 0, 1], ['bar_stool', 0, 2], ['bar_stool', 1, 2]] },
    games_col_mid: { w: 1, h: 1, p: [['tallplant', 0, 0]] },
    microscope_station: { pair: true, w: 5, h: 2, p: [['microscope_bench', 0, 0], ['longtable', 2, 0], ['desk_monitor', 2, 0], ['microscope', 3, 0], ['vial_rack', 4, 0], ['stool', 3, 1]] },
    specimen_store: { pair: true, w: 4, h: 1, wall: true, p: [['specimen_shelf', 0, 0], ['specimen_shelf', 2, 0]] },
    robot_cell: { w: 8, h: 3, p: [['hazardpad', 1, 2], ['robot_arm', 1, 0], ['control_pedestal', 0, 2], ['tool_chest', 3, 1], ['fabricator', 4, 0], ['tool_cart', 7, 1]] },
    machine_row: { pair: true, w: 5, h: 2, p: [['lathe', 0, 0], ['tool_chest', 3, 0], ['gas_cylinders', 4, 0], ['stool', 1, 1]] },
    // (his target workshop's front corners: an electronics bench, its stool and a plant, 2026-11-28)
    // his reference rooms' front corners: the CRT monitor bank on its stand, a bench, the hard equipment case (2026-11-30)
    eng_bench: { pair: true, w: 6, h: 2, p: [['monitor_bank', 0, 0], ['bench', 2, 0], ['stool', 3, 1]] },
    case_bench: { pair: true, w: 6, h: 2, p: [['equipment_case', 0, 0], ['bench', 2, 0], ['stool', 3, 1]] },
    elec_corner: { pair: true, w: 4, h: 2, p: [['electronics_bench', 0, 0], ['stool', 1, 1], ['tallplant', 3, 0]] },
    /* FROM THE ROUND-10 TARGET ROOMS (2026-11-28): each style's centre group, front-corner unit and side column, piece for piece
       as its painting has them. */
    cozy_hearth: { w: 8, h: 5, p: [['floral_rug', 0, 0], ['wingback_chair', 0, 1], ['tea_table', 2, 2], ['wingback_chair_rust', 6, 1]] },
    bureau_corner: { pair: true, w: 3, h: 2, p: [['tallplant', 0, 1], ['writing_bureau', 1, 0], ['stool', 1, 1]] },
    // (his target library's reading corner: a green armchair on a rug, the brass lamp leaning over it, a side table of books, a plant)
    // (his reference labs' front corners: a microscope bench beside a desk with its DNA screen and papers, a stool at the desk, 2026-11-30)
    /* THE WORK ROOMS PAINTED FOR HIM (round 15, 2026-11-30: "i want it to look a lot more like the generations"): each group is a
       piece of one painting, cut out and stood where it stands there. A front corner keeps the crew's own desk beside the painted one. */
    starmap_core: { w: 5, h: 4, p: [['starmap_table', 1, 1], ['podchair', 2, 0, 0], ['podchair', 0, 2, 3], ['podchair', 4, 2, 1], ['podchair', 2, 3, 2]] },
    micro_corner: { pair: true, w: 3, h: 2, p: [['microscope_desk', 0, 0]] },
    schematic_core: { w: 5, h: 2, p: [['operator_terminal', 0, 0], ['schematic_table', 1, 0], ['stool', 2, 1], ['stool', 4, 1]] },
    crt_bench_ws: { pair: true, w: 6, h: 2, p: [['crt_testbench', 0, 0], ['bench', 2, 0]] },
    crt_corner: { pair: true, w: 3, h: 2, p: [['crt_testbench', 0, 0]] },
    pump_col: { w: 2, h: 1, p: [['pump_bench', 0, 0]] },
    weld_core: { w: 7, h: 3, p: [['tool_chest', 0, 0], ['operator_terminal', 1, 1], ['weld_robot', 2, 0], ['hazardpad', 2, 2], ['jig_table', 4, 0], ['tool_chest', 6, 0]] },
    fab_bench_ws: { pair: true, w: 6, h: 2, p: [['inspect_bench', 0, 0], ['bench', 2, 0]] },
    fab_corner: { pair: true, w: 3, h: 2, p: [['inspect_bench', 0, 0]] },
    stock_col: { w: 1, h: 3, p: [['cylinder_stand', 0, 0], ['stock_rack', 0, 1]] },
    // (round 15's paintings, 2026-11-30: the chemistry lab, server room, operations command, design studio, newsroom and trading floor)
    chem_core: { w: 6, h: 1, p: [['chem_island', 0, 0]] },
    analyst_ws: { pair: true, w: 6, h: 2, p: [['analyst_desk', 0, 0], ['desk', 3, 0]] },
    analyst_corner: { pair: true, w: 3, h: 2, p: [['analyst_desk', 0, 0]] },
    solvent_col: { w: 1, h: 2, p: [['reagent_cart', 0, 0], ['reagent_cabinet', 0, 1]] },
    data_core_hero: { w: 8, h: 3, p: [['telemetry_console_w', 0, 0], ['data_core', 2, 0], ['telemetry_console_e', 6, 0]] },
    admin_ws: { pair: true, w: 5, h: 2, p: [['admin_desk', 0, 0], ['consoleL', 2, 0]] },
    admin_corner: { pair: true, w: 2, h: 2, p: [['admin_desk', 0, 0]] },
    rack_col: { w: 1, h: 4, p: [['server_cab_w', 0, 0], ['server_cab_w', 0, 1], ['server_cab_w', 0, 2], ['server_cab_w', 0, 3]] },
    rack_col_mid: { w: 1, h: 2, p: [['server_cab_w', 0, 0], ['server_cab_w', 0, 1]] },
    tactical_core: { w: 4, h: 2, p: [['tactical_table', 0, 0], ['swivel_chair', 0, 1], ['swivel_chair', 3, 1]] },
    super_ws: { pair: true, w: 6, h: 3, p: [['supervisor_desk', 0, 0], ['consoleL', 3, 0]] },
    super_corner: { pair: true, w: 3, h: 3, p: [['supervisor_desk', 0, 0]] },
    duty_col: { w: 3, h: 3, p: [['duty_console_w', 0, 0], ['stool', 1, 2]] },
    layout_core: { w: 6, h: 1, p: [['layout_table', 0, 0]] },
    tech_ws: { pair: true, w: 5, h: 2, p: [['tech_desk', 0, 0], ['desk', 2, 0]] },
    tech_corner: { pair: true, w: 2, h: 2, p: [['tech_desk', 0, 0]] },
    maquette_col: { w: 2, h: 3, p: [['maquette_shelf', 0, 0], ['plan_file_low', 0, 2]] },
    pigment_col: { w: 2, h: 2, p: [['pigment_drawers', 0, 0], ['roll_cubby', 0, 1]] },
    writers_core: { w: 7, h: 2, p: [['writer_desk', 0, 0], ['writer_desk', 4, 0], ['typing_chair', 1, 1], ['typing_chair', 5, 1]] },
    proof_ws: { pair: true, w: 5, h: 2, p: [['news_proof_desk', 0, 0], ['desk', 2, 0]] },
    proof_corner: { pair: true, w: 2, h: 2, p: [['news_proof_desk', 0, 0]] },
    archive_col: { w: 1, h: 4, p: [['archive_stack', 0, 0], ['archive_stack', 0, 2]] },
    doc_col: { w: 1, h: 1, p: [['document_case', 0, 0]] },
    broker_pit: { w: 7, h: 5, p: [['broker_desk', 0, 0], ['broker_desk', 4, 0], ['broker_chair', 1, 1], ['broker_chair', 5, 1], ['broker_desk', 0, 3], ['broker_desk', 4, 3], ['broker_chair', 1, 4], ['broker_chair', 5, 4]] },
    senior_ws: { pair: true, w: 5, h: 2, p: [['senior_desk', 0, 0], ['desk', 2, 0]] },
    senior_corner: { pair: true, w: 2, h: 2, p: [['senior_desk', 0, 0]] },
    filing_col: { w: 1, h: 2, p: [['trade_filing', 0, 0], ['trade_filing', 0, 1]] },
    coffee_col: { w: 2, h: 1, p: [['trade_coffee', 0, 0]] },
    // (round 17's galley and code lab, the two of six Andrew picked, 2026-11-30)
    range_core: { w: 8, h: 2, p: [['range_island', 0, 0]] },
    pass_corner: { pair: true, w: 5, h: 1, p: [['serving_pass', 0, 0], ['sidetable', 4, 0], ['coffee', 4, 0]] },
    // (the spice shelf and veg bins were painted side-on and drew sheared: front-facing pieces stand in, Andrew 12-02)
    spice_col: { w: 1, h: 2, p: [['tray_rack', 0, 0], ['quarters_minifridge', 0, 1]] },
    veg_col: { w: 1, h: 2, p: [['tallplant', 0, 0], ['tray_rack', 0, 1]] },
    dev_pod: { w: 7, h: 4, p: [['standing_desk', 0, 0], ['divider_shelf', 3, 0], ['standing_desk', 4, 0], ['dev_desk', 0, 2], ['dev_desk', 4, 2], ['mesh_chair', 1, 3], ['mesh_chair', 5, 3]] },
    hw_ws: { pair: true, w: 5, h: 2, p: [['hwtest_desk', 0, 0], ['desk', 2, 0]] },
    hw_corner: { pair: true, w: 2, h: 2, p: [['hwtest_desk', 0, 0]] },
    closet_col: { w: 2, h: 3, p: [['server_closet', 0, 0]] },
    lounge_col: { w: 2, h: 2, p: [['dev_beanbag', 0, 0]] },
    crew_desk: { w: 3, h: 2, p: [['desk', 0, 0]] },
    // (the crew's own desk beside the painted one, toward the middle, where the room is wide enough for both)
    micro_desk: { pair: true, w: 6, h: 2, p: [['microscope_desk', 0, 0], ['desk', 3, 0]] },
    nurse_desk_ws: { pair: true, w: 6, h: 2, p: [['nurse_desk', 0, 0], ['desk', 3, 0]] },
    grow_col: { w: 2, h: 2, p: [['grow_rack_cart', 0, 0]] },
    belljar_col: { w: 2, h: 1, p: [['belljar_cart', 0, 0]] },
    scanner_core: { w: 2, h: 2, p: [['diag_scanner', 0, 0]] },
    ward_col: { w: 3, h: 2, p: [['vitals_cart', 0, 0], ['ward_bed', 1, 0], ['iv_stand', 2, 0], ['sidetable', 0, 1], ['vial_rack', 0, 1]] },
    nurse_corner: { pair: true, w: 3, h: 2, p: [['nurse_desk', 0, 0]] },
    lab_desk_corner: { pair: true, w: 5, h: 2, p: [['microscope_bench', 0, 0], ['research_desk', 2, 0], ['stool', 3, 1]] },
    // (his reference medical room's side walls: a console with its monitors against the wall)
    // his reference medical room: a bed against each side wall under the back corner, its cart below (2026-11-30)
    med_col_back: { w: 2, h: 3, p: [['medbed', 0, 0], ['research_samplecart', 0, 2]] },
    // (his reference engineering room's centre: the engineer's desk, a red tool chest, the drafting table, a parts trolley, 2026-11-30)
    eng_core: { w: 11, h: 2, p: [['electronics_bench', 0, 0], ['stool', 1, 1], ['tool_chest', 3, 0], ['drafting_table', 4, 0], ['tool_cart', 8, 0], ['parts_shelf', 9, 0]] },
    // (his reference fabrication room's centre: the robot arm over the piece in its jig, its control pedestal, a tool cart, a press)
    fab_cell: { w: 9, h: 3, p: [['robot_arm', 0, 0], ['weld_bench', 2, 1], ['control_pedestal', 0, 2], ['hazardpad', 2, 2], ['tool_cart', 5, 1], ['generator', 7, 0]] },
    lib_reader: { pair: true, w: 4, h: 3, p: [['rug_small', 1, 0], ['brass_floorlamp', 0, 0], ['wingback_chair', 1, 0], ['sidetable', 3, 1], ['bookstack', 3, 1], ['tallplant', 0, 2]] },
    cozy_col_back: { w: 1, h: 3, p: [['blanket_chest', 0, 0], ['book_cubby', 0, 1]] },
    cozy_col_mid: { w: 1, h: 1, p: [['monstera', 0, 0]] },
    study_hall: { w: 10, h: 5, p: [['green_rug', 0, 0], ['spindle_chair', 2, 0], ['spindle_chair', 4, 0], ['spindle_chair', 6, 0], ['study_table', 1, 1], ['spindle_chair', 2, 3], ['spindle_chair', 5, 3], ['spindle_chair', 7, 3]] },
    billiard_hall: { w: 9, h: 5, p: [['billiard_rug', 0, 0], ['billiard_table', 1, 2]] },
    card_nook: { pair: true, w: 4, h: 2, p: [['card_chair', 0, 0], ['card_table', 1, 0], ['card_chair', 3, 0], ['tallplant', 0, 1]] },
    // (a bench either side of the tree as well as above and below it, a tile clear of the planter, as his target garden, 2026-11-30)
    citrus_court: { w: 9, h: 6, p: [['garden_bench', 2, 0], ['garden_bench', 5, 0], ['garden_bench_w', 1, 2], ['citrus_planter', 3, 2], ['garden_bench_e', 7, 2], ['garden_bench', 2, 5], ['garden_bench', 5, 5]] },
    potting_corner: { pair: true, w: 3, h: 2, p: [['potting_bench', 0, 0], ['plant', 0, 1], ['stool', 1, 1], ['watering_can', 2, 1]] },
    desk_pool: { w: 11, h: 5, p: [['crew_desk', 0, 0], ['crew_desk', 4, 0], ['crew_desk', 8, 0], ['swivel_chair', 1, 1], ['swivel_chair', 5, 1], ['swivel_chair', 9, 1], ['crew_desk', 0, 3], ['crew_desk', 4, 3], ['crew_desk', 8, 3], ['swivel_chair', 1, 4], ['swivel_chair', 5, 4], ['swivel_chair', 9, 4]] },
    coffee_corner: { pair: true, w: 4, h: 1, p: [['coffee_credenza', 0, 0]] },
    desk_col_back: { w: 1, h: 3, p: [['binder_shelf', 0, 0], ['supply_cupboard', 0, 2]] },
    // (two working seats at its head, where the crew sit to meet: the painted chairs down its sides are the look)
    boardroom_long: { w: 7, h: 7, p: [['boardroom_rug', 0, 0], ['chair', 2, 0], ['chair', 4, 0], ['conference_chair', 1, 2], ['conference_chair', 1, 3], ['conference_chair', 1, 4], ['boardroom_table', 2, 1], ['conference_chair_west', 5, 2], ['conference_chair_west', 5, 3], ['conference_chair_west', 5, 4]] },
    lectern_corner: { pair: true, w: 3, h: 1, p: [['tallplant', 0, 0], ['lectern', 1, 0]] },
    meet_col_back: { w: 1, h: 2, p: [['binder_shelf', 0, 0]] },
    plot_table: { w: 5, h: 2, p: [['handset_pedestal', 0, 0], ['plotting_table', 1, 0], ['handset_pedestal', 4, 0], ['swivel_chair', 1, 1], ['swivel_chair', 3, 1]] },
    df_corner: { pair: true, w: 3, h: 2, p: [['tallplant', 0, 1], ['df_desk', 1, 0]] },
    // (the comms room's working console stands where its painting has the direction-finding desks: the room must have one)
    df_console: { pair: true, w: 4, h: 2, p: [['tallplant', 0, 1], ['consoleL', 1, 0]] },
    packing_station: { w: 10, h: 2, p: [['pallet_jack', 0, 1], ['packing_bench', 2, 0], ['freight_pallet', 8, 0]] },
    dispatch_corner: { pair: true, w: 5, h: 1, p: [['tallplant', 0, 0], ['dispatch_counter', 1, 0]] },
    power_bay: { pair: true, w: 4, h: 2, p: [['generator', 0, 0], ['cable_reel', 2, 0], ['gas_cylinders', 3, 1]] },
    parts_wall: { pair: true, w: 4, h: 1, wall: true, p: [['parts_shelf', 0, 0], ['parts_shelf', 2, 0]] },
    cylinder_store: { pair: true, w: 4, h: 2, p: [['gas_cylinders', 0, 0], ['gas_cylinders', 1, 0], ['cable_reel', 2, 0], ['tool_chest', 3, 1]] },
    watch_post: { pair: true, w: 3, h: 2, p: [['control_pedestal', 0, 0], ['monitor_stand', 1, 0], ['control_pedestal', 2, 0], ['stool', 1, 1]] },
    squat_bay: { w: 6, h: 2, p: [['dumbbell_rack', 0, 0], ['squat_rack', 2, 0], ['dumbbell_rack', 4, 0]] },
    cardio_row: { pair: true, w: 5, h: 2, p: [['treadmill', 0, 0], ['exercise_bike', 2, 0], ['treadmill', 4, 0]] },
    galley_wall: { w: 5, h: 1, wall: true, p: [['galley', 0, 0], ['quarters_minifridge', 3, 0], ['coffee', 4, 0]] },
    wash_bay: { pair: true, w: 2, h: 2, wall: true, p: [['shower_pod', 0, 0], ['shower_pod', 1, 0]] },
    cot_row: { pair: true, w: 3, h: 2, p: [['cot', 0, 0], ['sidetable', 1, 0], ['desklamp', 1, 0], ['cot', 2, 0]] },
    hydro_rows: { pair: true, repeat: true, w: 3, h: 3, p: [['hydro_bed', 0, 0], ['hydro_bed', 0, 2]] },
    tree_court: { w: 8, h: 5, p: [['hydro_bed', 0, 0], ['hydro_bed', 5, 0], ['tree_planter', 3, 1], ['grow_tower', 2, 1], ['grow_tower', 5, 1], ['industrial_bench', 2, 4], ['tallplant', 0, 3], ['tallplant', 7, 3]] },
    fountain_court: { w: 8, h: 5, p: [['industrial_bench', 0, 0], ['industrial_bench', 5, 0], ['monstera', 3, 0], ['monstera', 4, 0], ['fountain', 3, 1], ['grow_tower', 2, 1], ['grow_tower', 5, 1], ['industrial_bench', 2, 4], ['tallplant', 0, 3], ['tallplant', 7, 3]] },
  };
  // (the space rooms painted for him: reactor, life support, airlock, helm, cargo hold, cryo bay, 2026-12-02)
  Object.assign(V, {
    reactor_core: { w: 4, h: 3, p: [['fusion_core', 0, 0]] },
    reactor_hero: { w: 8, h: 3, p: [['coolant_pump', 0, 1], ['fusion_core', 2, 0], ['coolant_pump', 6, 1]] },
    reactor_corner: { pair: true, w: 4, h: 1, p: [['reactor_console', 0, 0], ['dosimeter_rack', 3, 0]] },
    reactor_side: { w: 2, h: 2, p: [['capacitor_bank', 0, 0], ['coolant_pump', 0, 1]] },
    reactor_pump: { w: 2, h: 1, p: [['coolant_pump', 0, 0]] },
    reactor_corner2: { pair: true, w: 2, h: 1, p: [['core_monitor', 0, 0]] },
    ls_corner2: { pair: true, w: 2, h: 1, p: [['telemetry_console', 0, 0]] },
    helm_corner2: { pair: true, w: 2, h: 1, p: [['flight_recorder', 0, 0]] },
    cryo_corner2: { pair: true, w: 1, h: 2, p: [['revival_gurney', 0, 0]] },
    ls_plant: { w: 6, h: 2, p: [['return_blower', 0, 1], ['o2_scrubber', 2, 0], ['supply_blower', 4, 1]] },
    scrubber_core: { w: 2, h: 2, p: [['o2_scrubber', 0, 0]] },
    ls_corner: { pair: true, w: 3, h: 1, p: [['o2_console', 0, 0], ['atmo_analyzer', 2, 0]] },
    ls_col: { w: 1, h: 2, p: [['filter_locker', 0, 0], ['atmo_analyzer', 0, 1]] },
    ls_col_mid: { w: 2, h: 2, p: [['pressure_regulator', 0, 0], ['filter_locker', 0, 1]] },
    decon_core: { w: 4, h: 2, p: [['decon_arch', 0, 0]] },
    eva_corner: { pair: true, w: 3, h: 1, p: [['suit_bench', 0, 0], ['tether_reel', 2, 0]] },
    suit_col: { w: 2, h: 2, p: [['eva_suit_stand', 0, 0], ['helmet_locker', 0, 1]] },
    suit_col_mid: { w: 2, h: 1, p: [['eva_suit_stand', 0, 0]] },
    holo_hero: { w: 5, h: 2, p: [['readout_pedestal', 0, 0], ['holo_table', 1, 0], ['readout_pedestal', 4, 0]] },
    holo_nav: { w: 3, h: 2, p: [['holo_table', 0, 0]] },
    helm_corner: { pair: true, w: 5, h: 1, p: [['engineer_console', 0, 0], ['flight_recorder', 3, 0]] },
    helm_col: { w: 1, h: 2, p: [['radar_cabinet', 0, 0], ['transceiver_rack', 0, 1]] },
    helm_col_mid: { w: 2, h: 1, p: [['inertial_gyro', 0, 0]] },
    cargo_hero: { w: 5, h: 2, p: [['cargo_loader', 0, 0], ['container_stack', 3, 0]] },
    cargo_stack: { w: 2, h: 2, p: [['container_stack', 0, 0]] },
    cargo_corner: { pair: true, w: 3, h: 1, p: [['scan_station', 0, 0], ['grav_jack', 2, 0]] },
    cargo_col: { w: 2, h: 3, p: [['netted_cases', 0, 0], ['case_pallet', 0, 1], ['trunk_pallet', 0, 2]] },
    cryo_bank: { w: 7, h: 4, p: [['cryo_pod', 0, 0], ['cryo_pod_frost', 2, 0], ['cryo_pod_clear', 4, 0], ['cryo_pod', 6, 0], ['cryo_pod_frost', 0, 3], ['cryo_pod_clear', 2, 3], ['cryo_pod', 4, 3], ['cryo_pod_frost', 6, 3]] },
    cryo_row: { w: 7, h: 1, p: [['cryo_pod', 0, 0], ['cryo_pod_frost', 2, 0], ['cryo_pod_clear', 4, 0], ['cryo_pod', 6, 0]] },
    cryo_corner: { pair: true, w: 3, h: 1, p: [['vitals_console', 0, 0], ['scanner_cart', 2, 0]] },
    cryo_col: { w: 1, h: 2, p: [['revival_gurney', 0, 0]] },
  });
  for (const id of Object.keys(V)) V[id].id = id;

  /* RECIPES, by RoomStyles.ROOMS id. back: a centre piece and a motif walked out from it, mirrored; fill: true repeats the
     motif to the corners. hero: the room's reason to exist, largest that fits. fill: vignettes for the largest empty floor, in
     order, mirrored when the twin fits. density: how much of the floor it should read as occupied. accent: the floor style of
     the field the hero stands on. The conveyor hall has no recipe: its floor is for lines. */
  const RECIPES = {
    lounge: { back: { under: ['media_cabinet'], underTwin: ['aquarium_cabinet'] }, hero: ['sofa_set', 'snug_sofa'], fill: ['reading_pair', 'galley_wall', 'glass_bench', 'booth_pair', 'music_corner', 'beanbag_pit', 'coffee_point', 'easel_corner'], accent: 'ember', density: 0.3 },
    cozy: { back: { motif: ['wood_stove'], under: ['reading_shelf'] }, hero: ['cozy_hearth', 'snug_sofa', 'reading_pair'], fill: ['reading_pair', 'rest_corner', 'pet_corner', 'beanbag_pit', 'coffee_point', 'easel_corner'], accent: 'amber', density: 0.32 },
    games: { back: { centre: ['wall_sconce', 'viewport', 'wall_sconce'], motif: ['grand_jukebox', 'arcade_racer', 'pinball_planet', 'arcade_rocket'], run: 2, wall: [], tight: true }, hero: ['billiard_hall', 'pool_table', 'card_table'], fill: ['card_table', 'spectators', 'beanbag_pit', 'music_corner'], accent: 'ember', density: 0.32 },
    library: { back: { motif: ['archive_shelf'], under: ['card_catalogue'], tight: true }, hero: ['study_hall', 'study_table', 'reading_pair'], fill: ['reading_pair', 'telescope_nook', 'archive_table', 'easel_corner', 'display_case'], accent: 'ember', density: 0.28 },
    quarters: { back: { centre: ['slim_locker', 'washstand', 'slim_locker'], under: ['drawer_counter'], tight: true }, hero: ['quarters_commons', 'cafe_four', 'rest_corner', 'beanbag_pit'], fill: ['cot_row', 'bunk_bay', 'wash_bay', 'cryo_row', 'pet_corner', 'music_corner', 'glass_bench', 'rest_corner'], accent: 'moss', density: 0.28 },
    garden: { back: { centre: ['pump_cabinet'], under: ['lettuce_trough'], tight: true }, hero: ['citrus_court', 'tree_court', 'koi_court', 'grove'], fill: ['hydro_rows', 'plant_bed', 'potting_bench', 'grove', 'easel_corner'], accent: 'meadow', density: 0.3 },
    cafe: { back: { centre: ['serve_counter'], motif: ['coffee'], under: ['quarters_minifridge', 'coffee_counter'], tight: true }, hero: ['dining_hall', 'cafe_four', 'cafe_round'], fill: ['cafe_four', 'cafe_round', 'booth_pair', 'plant_bed'], accent: 'bone', density: 0.3 },
    desks: { back: { centre: ['filing_low', 'filing_low'], over: ['schedule_board', 'schedule_board'], under: ['flat_file'], wall: [], tight: true }, guideIn: 2, hero: ['desk_pool', 'desk_row', 'desk_nook'], fill: ['huddle', 'file_wall', 'break_bench', 'coffee_point', 'briefing_stand', 'reading_pair'], accent: 'teal', density: 0.26 },
    meeting: { back: { centre: ['display_cabinet', 'av_credenza', 'display_cabinet'], over: ['briefing_screen'], under: ['walnut_credenza'], doorMotif: ['display_cabinet'], wall: [], tight: true }, hero: ['boardroom_long', 'boardroom', 'huddle'], noGuide: true, fill: ['coffee_point', 'huddle', 'briefing_stand', 'break_bench'], accent: 'cobalt', density: 0.26 },
    // (a lab as his reference lab: the crew's two consoles stand on the back wall either side of the analyser, a specimen tube outside
    // each, the holo table in the middle; the front corners hold the microscope benches, not the consoles)
    lab: { words: ['research', 'science', 'laboratory'], back: { centre: ['assay_console'], over: ['waveform_panel'], tight: true }, hero: ['starmap_core', 'holo_core', 'orrery_core'], must: { needs: ['microscope_desk', 'desk'], v: ['micro_corner', 'micro_desk', 'lab_desk'] }, fill: ['microscope_station', 'med_bay', 'sample_station', 'specimen_store', 'specimen_row', 'cold_store', 'culture_table'], accent: 'teal', density: 0.28 },
    workshop: { words: ['engineering', 'engine', 'maintenance'], back: { sides: [['pressure_tower', '@engine_display', 'regulator_console', 'regulator_console', 'turbine_housing'], ['spares_shelf', 'power_cabinet', 'waveform_analyzer', 'cooling_manifold']], tight: true }, guideIn: 1, hero: ['schematic_core', 'eng_core', 'robot_cell'], must: { needs: ['crt_testbench', 'bench'], v: ['crt_corner', 'crt_bench_ws', 'eng_bench', 'bench_nook'] }, fill: ['machine_row', 'power_bay', 'forge', 'parts_row', 'parts_wall', 'supply_cart', 'thread_store', 'packing_line', 'salvage_heap'], accent: 'rust', density: 0.3 },
    comms: { back: { centre: ['transmitter_console', 'transmitter_console'], over: ['wave_scope', 'wave_scope'], under: ['tape_logger'], tight: true }, hero: ['plot_table', 'war_table', 'tactical', 'ops_row', 'console_nook'], must: { needs: ['df_desk', 'consoleL'], v: ['df_corner', 'df_console', 'ops_row', 'console_nook'] }, fill: ['intel_island', 'watch_post', 'signal_rack', 'coffee_point', 'briefing_stand', 'mail_bay'], accent: 'cobalt', density: 0.28 },
    storage: { back: { motif: ['slim_locker', 'case_rack', 'parts_cabinet'], fill: true, toCorner: true, tight: true }, hero: ['packing_station', 'pallet_row'], fill: ['pallet_row', 'cylinder_store', 'locker_block', 'power_bay', 'supply_cart', 'sorting_line', 'packing_line'], accent: 'rust', density: 0.34 },
    // the main room, dressed round what already works there: a bridge with nothing but its desk is the first thing anyone sees
    court: { hero: ['koi_court'], fill: ['grove', 'reading_pair', 'potting_bench', 'glass_bench'], accent: 'meadow', density: 0.16 },
    bridge: { back: { centre: ['bigscreen'], motif: ['chartwall', 'screens'] }, hero: ['holo_core'], fill: ['huddle', 'break_bench', 'reading_pair', 'coffee_point', 'file_wall', 'briefing_stand'], density: 0.24 },
    gym: { back: { centre: ['gym_rack'], motif: ['punchbag'], under: ['dumbbell_rack'], tight: true }, hero: ['lift_mat', 'weights_pair'], fill: ['squat_bay', 'cardio_row', 'spar_ring', 'bag_row', 'coffee_point', 'cooldown', 'locker_bench'], spare: ['cooldown', 'locker_bench'], accent: 'crimson', density: 0.28 },
  };

  /* VARIANTS: the second and third room of a style in one station, so a street of galleries is not one room stamped five times. Only the
     pieces of the composition change: a recipe's must (a style's real equipment) and accent stay. */
  const VARIANTS = {
    lounge: [{ back: { centre: ['fishtank'], motif: ['bookshelf', 'plant', 'bookshelf'] }, hero: ['beanbag_pit', 'snug_sofa'], fill: ['booth_pair', 'pet_corner', 'reading_pair', 'coffee_point', 'glass_bench'] },
      { back: { centre: ['viewport'], motif: ['plant', 'bookshelf'] }, hero: ['card_table', 'snug_sofa'], fill: ['music_corner', 'reading_pair', 'coffee_point', 'easel_corner'] }],
    cozy: [{ back: { centre: ['fishtank'], motif: ['bookshelf', 'plant'] }, hero: ['reading_pair', 'snug_sofa'], fill: ['beanbag_pit', 'music_corner', 'coffee_point', 'glass_bench'] },
      { hero: ['beanbag_pit', 'snug_sofa'], fill: ['rest_corner', 'easel_corner', 'reading_pair', 'pet_corner'] }],
    games: [{ back: { motif: ['jukebox', 'arcade', 'pinball', 'arcade', 'jukebox'], tight: true }, hero: ['card_table', 'pool_table'], fill: ['dj_corner', 'booth_pair', 'photo_set', 'bar_nook', 'spectators'] },
      { back: { centre: ['bigscreen'], motif: ['arcade2', 'gachapon'], tight: true }, hero: ['beanbag_pit', 'card_table'], fill: ['bar_nook', 'dj_corner', 'card_table', 'music_corner', 'spectators'] }],
    library: [{ back: { motif: ['chartwall', 'bookshelf', 'chartwall'] }, hero: ['exhibit_hall', 'telescope_nook'], fill: ['display_case', 'telescope_nook', 'glass_bench'] },
      { back: { centre: ['bigscreen'], motif: ['bookshelf', 'plant'] }, hero: ['archive_table', 'reading_pair'], fill: ['display_case', 'easel_corner', 'reading_pair', 'archive_table'] }],
    quarters: [{ hero: ['beanbag_pit', 'rest_corner'], fill: ['cryo_row', 'bunk_bay', 'glass_bench', 'pet_corner'] },
      { hero: ['reading_pair', 'rest_corner'], fill: ['bunk_bay', 'music_corner', 'easel_corner', 'rest_corner'] }],
    garden: [{ hero: ['fountain_court', 'grove', 'koi_court'], fill: ['hydro_rows', 'plant_bed', 'reading_pair', 'potting_bench'] },
      { back: { motif: ['monstera', 'tallplant'], fill: true, tight: true }, hero: ['plant_bed', 'grove'], fill: ['reading_pair', 'potting_bench', 'telescope_nook', 'grove', 'plant_bed'] },
      { words: ['hydroponics', 'farm', 'nursery', 'botanical'], back: { centre: ['pump_cabinet'], over: ['waveform_panel'], sides: [['herb_rack', 'water_tanks'], ['herb_rack', 'water_tanks']], tight: true },
        hero: ['hydro_core', 'hydro_rows'], fill: ['potting_bench', 'plant_bed'], guideIn: 1 }],
    // (his pick of round 17: the station galley, its range island under the extractor, serving passes in the front corners)
    cafe: [{ words: ['galley', 'kitchen', 'kitchens', 'cookhouse', 'chef', 'chefs', 'cooking', 'cook'], deck: { style: 'bone', mat: 'checker' }, walls: { mat: 'service' }, back: { sides: [['prep_counter', 'bread_oven'], ['crockery_cupboard', '@plate_shelf', 'rinse_sink', 'dishwasher']], tight: true }, hero: ['range_core', 'cafe_four'], fill: ['pass_corner'],
      slots: { corner: ['pass_corner', 'cafe_corner'], side: [], flank: [], column: { back: ['spice_col', 'cafe_col_back'], mid: ['veg_col', 'cafe_col_mid'] } } },
      { hero: ['cafe_round', 'cafe_four'], fill: ['booth_pair', 'cafe_round', 'plant_bed'] },
      { back: { centre: ['quarters_vending'], motif: ['coffee', 'plant', 'quarters_minifridge'], tight: true }, hero: ['card_table', 'cafe_round'], fill: ['booth_pair', 'coffee_point', 'glass_bench', 'plant_bed'] }],
    // (his painted design studio, newsroom and trading floor, 2026-11-30)
    desks: [{ words: ['design', 'studio', 'drafting', 'architecture', 'architect', 'creative', 'blueprint', 'blueprints'], deck: { style: 'walnut', mat: 'plank' }, back: { sides: [['plan_pigeonhole', '@pinboard_drawings', 'flat_file', 'roll_stand'], ['plan_pigeonhole', '@pinboard_drawings', 'flat_file', 'paper_cutter']], tight: true }, hero: ['layout_core', 'desk_row'], must: { needs: ['tech_desk', 'desk'], v: ['tech_corner', 'desk_nook'] }, fill: ['coffee_corner'],
      slots: { corner: ['tech_corner', 'coffee_corner'], side: [], flank: [], column: { back: ['maquette_col', 'desk_col_back'], mid: ['pigment_col', 'work_col_mid'] } } },
      // (his pick of round 17: the code lab, four dev desks round a shelf, architecture and build boards on the back wall)
      { words: ['code', 'coding', 'coder', 'coders', 'dev', 'devs', 'developer', 'developers', 'software', 'programming', 'programmers', 'hacker', 'hackers', 'devops'], deck: { style: 'teal', mat: 'tile' }, back: { sides: [['?dev_locker', '@arch_whiteboard', 'test_bench'], ['?dev_locker', '@build_board', 'build_bench']], tight: true }, hero: ['dev_pod', 'desk_pool'], must: { needs: ['hwtest_desk', 'desk'], v: ['hw_corner', 'desk_nook'] }, fill: ['coffee_corner'],
      slots: { corner: ['hw_corner', 'coffee_corner'], side: [], flank: [], column: { back: ['lounge_col', 'desk_col_back'], mid: ['closet_col', 'work_col_mid'] } } },
      { words: ['news', 'newsroom', 'press', 'writing', 'writer', 'writers', 'editorial', 'copy', 'journal', 'journalism', 'publishing', 'docs', 'documentation'], back: { centre: ['teletype_bench'], over: ['story_board'], sides: [['card_catalog_tall'], ['card_catalog_tall']], tight: true }, hero: ['writers_core', 'desk_row'], must: { needs: ['news_proof_desk', 'desk'], v: ['proof_corner', 'desk_nook'] }, fill: ['coffee_corner'],
      slots: { corner: ['proof_corner', 'coffee_corner'], side: [], flank: [], column: { back: ['archive_col', 'desk_col_back'], mid: ['doc_col', 'work_col_mid'] } } },
      { words: ['trading', 'trade', 'trader', 'traders', 'stock', 'stocks', 'exchange', 'broker', 'brokers', 'brokerage', 'market', 'markets', 'finance', 'financial', 'investing'], back: { centre: ['tape_printer', 'opening_bell'], over: ['exchange_board'], sides: [['quote_rack'], ['quote_rack']], tight: true }, hero: ['broker_pit', 'desk_pool'], must: { needs: ['senior_desk', 'desk'], v: ['senior_corner', 'desk_nook'] }, fill: ['coffee_corner'],
      slots: { corner: ['senior_corner', 'coffee_corner'], side: [], flank: [], column: { back: ['filing_col', 'desk_col_back'], mid: ['coffee_col', 'work_col_mid'] } } }],
    meeting: [{ back: { centre: ['whiteboard'], motif: ['plant', 'chartwall'] }, hero: ['war_table', 'huddle'], fill: ['break_bench', 'coffee_point', 'briefing_stand'] },
      { hero: ['huddle'], fill: ['huddle', 'reading_pair', 'break_bench'] },
      { words: ['home'], deck: { style:'hull', mat:'spine' }, walls: { mat:'plating' },
        back: { centre: ['small_viewport','small_viewport'], sides: [['server_cab_w','duty_console_w'],['duty_console_e','server_cab_e']], tight:true },
        hero: ['starmap_core','huddle'], fill: ['desk_nook','break_bench','coffee_point'] }],
    // (the second lab is his reference medical room: beds under the windows, the orrery in the middle with a bed either side of it,
    // monitor consoles against the side walls, 2026-11-30)
    lab: [
      // (his painted cryo bay: two rows of long-sleep pods round the mainframe, gurneys and scanner carts down the sides, 2026-12-02)
      { words: ['cryo', 'cryogenic', 'cryogenics', 'stasis', 'hibernation', 'hypersleep', 'cryosleep'], deck: { style: 'hull', mat: 'maggrid' }, walls: { mat: 'service' }, back: { centre: ['cryo_mainframe'], sides: [['cryo_manifold', '@small_viewport'], ['cryo_manifold', '@small_viewport']], tight: true }, hero: ['cryo_bank', 'cryo_row'], must: { needs: ['vitals_console', 'nurse_desk', 'desk'], v: ['cryo_corner'] }, fill: [], corners: [], dressAs: { corner: 'scanner_cart', sides: [], pocket: [], wall: [], tops: [], pair: [] },
        slots: { corner: ['cryo_corner', 'cryo_corner2'], side: [], flank: [], column: { back: ['cryo_col'], mid: [] } } },
      { words: ['medical', 'med', 'medbay', 'infirmary', 'hospital', 'clinic', 'surgery', 'sickbay', 'ward'], deck: { style: 'sterile', mat: 'tile' }, walls: { mat: 'pressure' }, backCorner: ['pharmacy_cabinet', 'linen_cabinet'], back: { centre: ['oxygen_stand', 'vitals_tower', 'sterilizer_cabinet', 'blood_analyzer', 'oxygen_stand'], over: ['surgical_light'], tight: true }, hero: ['scanner_core', 'orrery_core'], must: { needs: ['nurse_desk', 'desk'], v: ['nurse_corner', 'lab_desk'] }, fill: ['med_bay', 'sample_station'],
      slots: { corner: ['nurse_corner', 'lab_desk_corner'], side: ['med_bay'], flank: [], column: { back: ['ward_col', 'med_col_back'], mid: ['lab_col_mid'] } } },
      // (his painted chemistry lab: fume hoods either side of the extraction console, the long island in the middle, 2026-11-30)
      { words: ['chemistry', 'chem', 'chemical', 'chemicals', 'chemlab', 'reagent', 'reagents'], back: { centre: ['fume_hood', 'extraction_console', 'fume_hood'], over: ['waveform_panel'], sides: [['reagent_cabinet'], ['reagent_cabinet']], tight: true }, hero: ['chem_core', 'orrery_core'], must: { needs: ['analyst_desk', 'desk'], v: ['analyst_corner', 'lab_desk'] }, fill: ['sample_station'],
        slots: { corner: ['analyst_corner', 'lab_desk_corner'], side: [], flank: [], column: { back: ['solvent_col', 'lab_col_back'], mid: ['lab_col_mid'] } } },
      { words: ['observatory', 'telescope', 'astronomy'], deck: { style: 'indigo', mat: 'flightdeck' }, walls: { mat: 'viewport' }, back: { centre: ['antenna_amp', 'plotting_table', 'antenna_amp'], sides: [['radar_cabinet', 'transceiver_rack'], ['radar_cabinet', 'transceiver_rack']], tight: true },
        hero: ['orrery_core', 'starmap_core'], fill: ['sample_station'], slots: { corner: ['micro_corner'], side: [], flank: [], column: { back: ['cm_col_back'], mid: [] } } },
      { words: ['biology', 'biolab', 'xenobiology'], deck: { style: 'jade', mat: 'alloy' }, walls: { mat: 'service' }, back: { centre: ['assay_console'], over: ['waveform_panel'], sides: [['sample_fridge', 'specimen_shelf'], ['sample_fridge', 'specimen_shelf']], tight: true },
        hero: ['culture_core', 'starmap_core'], fill: ['sample_station', 'specimen_row'], guideIn: 1 }],
    // (the second workshop is his reference fabrication room: the robot cell in the middle, presses and power either side)
    workshop: [
      // (his painted reactor core: the fusion core in its striped ring, breakers and shielded racks along the wall, 2026-12-02)
      { words: ['reactor', 'fusion', 'power', 'powerplant'], deck: { style: 'hull', mat: 'tread' }, walls: { mat: 'pipework' }, back: { centre: ['core_monitor'], over: ['observation_slit'], sides: [['breaker_cabinet', '@coolant_valves', 'shield_rack', 'capacitor_bank'], ['breaker_cabinet', '@coolant_valves', 'shield_rack', 'capacitor_bank']], tight: true }, guideIn: 1, hero: ['reactor_hero', 'reactor_core'], must: { needs: ['reactor_console', 'crt_testbench', 'bench'], v: ['reactor_corner'] }, fill: [], corners: [], dressAs: { corner: 'dosimeter_rack', sides: [], pocket: [], wall: [], tops: [], pair: [] },
        slots: { corner: ['reactor_corner', 'reactor_corner2'], side: [], flank: [], column: { back: ['reactor_side'], mid: ['reactor_pump'] } } },
      // (his painted life support plant: the scrubber stack between its blowers, tanks and adsorbers under the ports, 2026-12-02)
      { words: ['life', 'lifesupport', 'oxygen', 'atmosphere', 'atmospherics', 'scrubber', 'scrubbers', 'recycling', 'environmental'], deck: { style: 'hull', mat: 'plate' }, walls: { mat: 'pipework' }, back: { sides: [['water_tanks', '@small_viewport', 'co2_rack', 'vent_cassette'], ['water_tanks', '@small_viewport', 'co2_rack', 'vent_cassette']], tight: true }, guideIn: 1, hero: ['ls_plant', 'scrubber_core'], must: { needs: ['o2_console', 'telemetry_console', 'crt_testbench', 'bench'], v: ['ls_corner'] }, fill: [], corners: [], dressAs: { corner: 'filter_locker', sides: [], pocket: [], wall: [], tops: [], pair: [] },
        slots: { corner: ['ls_corner', 'ls_corner2'], side: [], flank: [], column: { back: ['ls_col'], mid: ['ls_col_mid'] } } },
      { words: ['fabrication', 'fab', 'fabricator', 'machining', 'machine', 'welding', 'robotics', 'manufacturing'], deck: { style: 'rust', mat: 'tread' }, walls: { mat: 'braced' }, back: { sides: [['@socket_board', 'tool_locker_pair', 'bit_chest', 'hydraulic_press'], ['tool_carousel', 'cnc_mill', 'industrial_servicecab']], tight: true }, guideIn: 1, hero: ['weld_core', 'fab_cell', 'robot_cell'], must: { needs: ['inspect_bench', 'bench'], v: ['fab_corner', 'case_bench', 'bench_nook'] }, fill: ['power_bay', 'machine_row', 'parts_row', 'supply_cart'], slots: { corner: ['fab_corner', 'case_bench', 'bench_nook'], side: ['power_bay', 'machine_row'], flank: [], column: { back: ['stock_col', 'ws_col_back'], mid: ['ws_col_mid'] } } },
      { hero: ['bench_nook', 'fab_bay'], fill: ['robot_cell', 'supply_cart', 'parts_wall', 'packing_line', 'machine_row', 'parts_row'] }],
    // (his painted server room and operations command, 2026-11-30)
    comms: [
      // (his painted helm: two flight consoles under the long forward viewport, the holo plot in the middle, 2026-12-02)
      { words: ['helm', 'navigation', 'nav', 'pilot', 'pilots', 'piloting', 'flight', 'cockpit', 'astrogation', 'navigator'], deck: { style: 'hull', mat: 'flightdeck' }, walls: { mat: 'bulkhead' }, back: { centre: ['helm_console', 'copilot_console'], over: ['helm_viewport'], sides: [['transceiver_rack', 'radar_cabinet', '@attitude_panel', 'antenna_amp', 'inertial_gyro'], ['transceiver_rack', 'radar_cabinet', '@attitude_panel', 'antenna_amp', 'inertial_gyro']], tight: true }, hero: ['holo_hero', 'holo_nav'], must: { needs: ['helm_console', 'copilot_console', 'engineer_console', 'consoleL', 'df_desk'], v: ['helm_corner'] }, fill: [], corners: [], dressAs: { corner: 'radar_cabinet', sides: [], pocket: [], wall: [], tops: [], pair: [] },
        slots: { corner: ['helm_corner', 'helm_corner2'], side: [], flank: [], column: { back: ['helm_col'], mid: ['helm_col_mid'] } } },
      { words: ['server', 'servers', 'data', 'datacenter', 'datacentre', 'mainframe', 'compute', 'database', 'backup', 'backups'], back: { centre: ['coolant_manifold'], fixed: true, sides: [['cooling_tower', 'service_bench', 'patch_rack'], ['cooling_tower', 'service_bench', 'patch_rack']], tight: true }, hero: ['data_core_hero', 'ops_row'], must: { needs: ['admin_desk', 'consoleL'], v: ['admin_corner', 'console_nook'] }, fill: ['signal_rack'],
      slots: { corner: ['admin_corner', 'console_nook'], side: [], flank: [], column: { back: ['rack_col', 'cm_col_back'], mid: ['rack_col_mid', 'cm_col_mid'] } } },
      { words: ['command', 'ops', 'operations', 'control', 'mission', 'watch', 'situation'], back: { centre: ['watch_console', 'watch_console'], over: ['situation_monitor', 'traffic_monitor'], sides: [['armoured_cabinet', '@beacon_strip'], ['armoured_cabinet', '@beacon_strip']], tight: true }, hero: ['tactical_core', 'tactical', 'war_table'], must: { needs: ['supervisor_desk', 'consoleL'], v: ['super_corner', 'df_console', 'console_nook'] }, fill: ['watch_post', 'briefing_stand'],
      slots: { corner: ['super_corner', 'df_corner', 'console_nook'], side: [], flank: [], column: { back: ['duty_col', 'cm_col_back'], mid: ['cm_col_mid'] } } }],
    storage: [
      // (his painted cargo hold: the loader and a container stack in the lane, the freight gate between manifest terminals, 2026-12-02)
      { words: ['cargo', 'freight', 'hold', 'loading', 'logistics', 'shipping', 'warehouse', 'quartermaster'], deck: { style: 'hull', mat: 'treadway' }, walls: { mat: 'utility' }, back: { centre: ['freight_gate'], sides: [['lashing_cabinet', '@small_viewport', 'netted_cases', '@manifest_terminal', 'case_pallet'], ['lashing_cabinet', '@small_viewport', 'netted_cases', '@manifest_terminal', 'case_pallet']], tight: true }, guideIn: 1, hero: ['cargo_hero', 'cargo_stack'], fill: [], corners: [], dressAs: { corner: 'lashing_cabinet', sides: [], pocket: [], wall: [], tops: [], pair: [] },
        slots: { corner: ['cargo_corner'], side: [], flank: [], column: { back: ['cargo_col'], mid: [] } } },
      // (his painted airlock and EVA bay: the hatch between oxygen racks, suits down both walls, the decon arch in the middle, 2026-12-02)
      { words: ['airlock', 'airlocks', 'eva', 'spacewalk', 'suit', 'suits', 'egress'], deck: { style: 'hull', mat: 'plate' }, walls: { mat: 'bulkhead' }, back: { centre: ['airlock_hatch'], sides: [['o2_rack', '@cycle_panel', 'pressure_manifold', 'o2_rack'], ['o2_rack', '@cycle_panel', 'pressure_manifold', 'o2_rack']], tight: true }, guideIn: 1, hero: ['decon_core'], fill: [], corners: [], dressAs: { corner: 'helmet_locker', sides: [], pocket: [], wall: [], tops: [], pair: [] },
        slots: { corner: ['eva_corner'], side: [], flank: [], column: { back: ['suit_col'], mid: ['suit_col_mid'] } } },
      { hero: ['supply_cart', 'pallet_row'], fill: ['pallet_row', 'locker_block', 'sorting_line', 'mail_bay'] },
      { back: { motif: ['rackV', 'industrial_locker'], fill: true, tight: true }, fill: ['supply_cart', 'parts_row', 'sorting_line', 'packing_line'] }],
    gym: [{ hero: ['spar_ring', 'lift_mat', 'weights_pair'], fill: ['cardio_row', 'weights_pair', 'bag_row', 'cooldown', 'coffee_point'] },
      { hero: ['weights_pair', 'lift_mat'], fill: ['squat_bay', 'bag_row', 'cooldown', 'coffee_point', 'locker_bench', 'spar_ring'] }],
  };
  // the n-th room of a style: the recipe itself, then its variants, then round again
  /* What a room takes when its own groups have all stood and floor is still bare. It was one list for every style, grove first: the
     reason a gym, a lab and an arcade all ended in the same plants. A recipe's own spare list wins over its family's. */
  const SPARES = { living: ['reading_pair', 'glass_bench', 'grove'], work: ['break_bench', 'briefing_stand', 'huddle'], heavy: ['supply_cart', 'sorting_line', 'salvage_heap'], play: ['spectators', 'beanbag_pit', 'music_corner'], green: ['grove', 'potting_bench', 'reading_pair'] };
  /* THE DENSE STANDARD (2026-11-24). What a room is dressed with once its groups stand: more along the back wall, storage against
     the side walls, something on every table, and a deck with hardware in it (grates, hatches, a stencil at the door). By family,
     then by style where a style has its own. Everything here is decoration, and the deck pieces are walked over. */
  const FAMILY_OF = id => FAMILY[id] || 'work';
  const DRESS = {
    living: { lamp: 'brass_floorlamp', pocket: ['tallplant', 'sidetable', 'plant'], wall: ['bookshelf', 'plant', 'sidetable'], sides: ['bookshelf', 'tallplant', 'sidetable'], tops: ['mug', 'bookstack', 'desklamp', 'radio', 'figurine'] },
    work: { lamp: 'deck_light', pocket: ['monitor_stand', 'tallplant', 'sidetable', 'rackV'], wall: ['monitor_stand', 'industrial_drawerbank', 'plant'], sides: ['monitor_stand', 'industrial_drawerbank', 'tallplant'], tops: ['desk_monitor', 'mug', 'desklamp', 'bookstack'], pair: ['floor_grate', 'industrial_floorvent'], front: 'floor_grille' },
    heavy: { lamp: 'deck_light', pocket: ['tool_chest', 'gas_cylinders', 'cable_reel', 'boxes', 'crate'], wall: ['parts_shelf', 'gas_cylinders', 'industrial_locker', 'cable_reel'], sides: ['parts_shelf', 'gas_cylinders', 'cable_reel', 'tool_chest'], tops: ['toolbox', 'mug', 'desk_monitor'], pair: ['floor_hatch', 'floor_grate', 'hazardpad'], front: 'floor_grille' },
    play: { lamp: 'brass_floorlamp', pocket: ['speaker', 'tallplant', 'sidetable'], wall: ['speaker', 'plant', 'gachapon'], sides: ['speaker', 'tallplant', 'sidetable'], tops: ['mug', 'figurine', 'radio'] },
    green: { lamp: 'deck_light', pocket: ['grow_tower', 'tallplant', 'monstera', 'plant'], wall: ['grow_tower', 'industrial_planter', 'monstera'], sides: ['grow_tower', 'industrial_planter', 'monstera'], tops: ['plant', 'mug', 'toolbox'], front: 'floor_grille' },
  };
  const DRESS_STYLE = {
    lab: { pocket: ['monitor_stand', 'gas_cylinders', 'research_samplecart', 'terrarium', 'specimen_shelf'], wall: ['specimen_shelf', 'monitor_stand', 'incubator'], sides: ['specimen_shelf', 'monitor_stand', 'gas_cylinders'], tops: ['desk_monitor', 'vial_rack', 'microscope', 'mug'], decal: 'decal_medcross' },
    workshop: { decal: 'decal_gear', pair: ['floor_grate', 'hazardpad'] },
    // (his target stores keep grates beside the packing bench: a hatch's black square read as a hole in the deck, 2026-11-30)
    storage: { decal: 'decal_arrow', pair: ['floor_grate'] },
    comms: { pocket: ['monitor_stand', 'control_pedestal', 'rackV', 'tallplant'], wall: ['monitor_stand', 'rackV', 'control_pedestal'], sides: ['monitor_stand', 'control_pedestal', 'rackV'], decal: 'decal_power' },
    gym: { pocket: ['dumbbell_rack', 'tallplant', 'sidetable'], wall: ['dumbbell_rack', 'plant', 'industrial_locker'], sides: ['dumbbell_rack', 'tallplant', 'industrial_locker'], tops: ['mug', 'radio'], pair: ['floor_grate'], decal: 'decal_arrow' },
    bridge: { decal: 'decal_arrow' },
  };
  /* SLOTS (2026-11-27): which of a style's groups stand in its fixed places. Only tidy units of touching pieces: a junk pile, a
     pallet stack or a parts heap reads as a mess anywhere but a store, so it is never offered here. A style with no list uses
     its fill groups. */
  const SLOTS = {
    lab: { corner: ['micro_corner', 'lab_desk_corner'], side: ['belljar_col', 'sample_station'], flank: [] },
    workshop: { corner: ['crt_corner', 'eng_bench', 'elec_corner', 'machine_row', 'bench_nook'], side: ['power_bay', 'cylinder_store', 'machine_row'], flank: ['machine_row', 'supply_cart'] },
    storage: { corner: ['dispatch_corner', 'cylinder_store', 'supply_cart'], side: ['power_bay', 'cylinder_store', 'supply_cart'], flank: ['supply_cart', 'cylinder_store'] },
    comms: { corner: ['df_corner', 'watch_post', 'console_nook', 'intel_island'], side: ['watch_post', 'mail_bay'], flank: ['briefing_stand', 'watch_post'] },
    gym: { corner: ['cardio_row', 'weights_pair'], side: ['locker_bench', 'cooldown'], flank: ['cardio_row', 'squat_bay'] },
    garden: { corner: ['potting_corner', 'potting_bench', 'plant_bed'], side: ['hydro_rows', 'plant_bed'], flank: ['hydro_rows', 'plant_bed'] },
    quarters: { corner: ['writing_desk', 'cot_row'], side: ['cot_row', 'pet_corner'], flank: ['cot_row', 'glass_bench'] },
    lounge: { corner: ['reading_pair'], side: ['reading_pair', 'pet_corner'], flank: ['music_corner', 'glass_bench'] },
    cozy: { corner: ['bureau_corner', 'reading_pair', 'rest_corner'], side: ['pet_corner', 'reading_pair'], flank: ['reading_pair', 'glass_bench'] },
    games: { corner: ['card_nook', 'spectators', 'music_corner'], side: ['spectators', 'beanbag_pit'], flank: ['card_table', 'spectators'] },
    library: { corner: ['lib_reader', 'reading_pair', 'archive_table', 'reading_pair', 'telescope_nook'], side: ['display_case', 'reading_pair'], flank: ['display_case', 'reading_pair'] },
    cafe: { corner: ['cafe_corner', 'cafe_round'], side: ['cafe_round', 'plant_bed'], flank: ['cafe_four', 'cafe_round'] },
    desks: { corner: ['coffee_corner', 'desk_nook', 'huddle'], side: ['huddle', 'break_bench'], flank: ['huddle', 'break_bench'] },
    meeting: { corner: ['lectern_corner', 'huddle', 'break_bench'], side: ['briefing_stand', 'huddle'], flank: ['huddle', 'break_bench'] },
  };
  /* THE BACK CORNERS and THE SIDE COLUMNS by style (2026-11-27): the corner piece beside each back corner (left, right: the same
     width, so the wall balances) and the units lined down each side wall from it. */
  const BACK_CORNER = {
    lab: ['crystal_cabinet', 'sample_fridge'], workshop: ['industrial_locker', 'parts_shelf'], comms: ['rack', 'rack'],
    gym: ['locker_pair', 'locker_pair'], quarters: ['plant_bookcase', 'plant_bookcase'], lounge: ['plant_bookcase', 'plant_bookcase'],
    cafe: ['quarters_vending', 'quarters_vending'], desks: ['filing_tower', 'filing_tower'], meeting: ['tallplant', 'tallplant'],
    library: ['archive_shelf', 'archive_shelf'], garden: ['herb_rack', 'herb_rack'],
  };
  const COLUMNS = {
    lab: { back: ['grow_col', 'lab_col_back'], mid: ['belljar_col', 'lab_col_mid'] }, workshop: { back: ['pump_col', 'ws_col_back'], mid: [] },
    storage: { back: ['st_col_back'], mid: ['st_col_mid'] }, comms: { back: ['cm_col_back'], mid: ['cm_col_mid'] },
    gym: { back: ['gym_col_back'], mid: ['gym_col_mid'] }, garden: { back: ['gd_col_back'], mid: ['gd_col_mid'] },
    quarters: { back: ['q_col_back'], mid: ['q_col_mid'] }, lounge: { back: ['lg_col_back'], mid: ['lg_col_mid'] },
    cozy: { back: ['cozy_col_back'], mid: ['cozy_col_mid'] }, library: { back: ['lib_col_back'], mid: ['lib_col_mid'] },
    cafe: { back: ['cafe_col_back'], mid: ['cafe_col_mid'] }, desks: { back: ['desk_col_back'], mid: ['work_col_mid'] },
    meeting: { back: ['meet_col_back'], mid: ['meet_col_back'] }, games: { back: ['games_col_back'], mid: ['games_col_mid'] },
  };
  const dressOf = id => Object.assign({}, DRESS[{ bridge: 'work', court: 'green' }[id] || FAMILY_OF(id)] || DRESS.work, DRESS_STYLE[id], BACK_CORNER[id] ? { backCorner: BACK_CORNER[id] } : null);
  /* A ROOM ASKED FOR BY NAME GETS THAT ROOM (2026-11-30, Andrew's work rooms: a medical bay, a server room, a trading floor). A
     variant with `words` is the one a room whose name holds one of them takes ("MED BAY" -> the medical lab), a recipe's own
     `words` keep its base layout ("RESEARCH LAB"); any other room takes the n-th: the recipe, then its variants, round again. */
  const nameWords = name => ' ' + String(name || '').toLowerCase().replace(/[^a-z]+/g, ' ') + ' ';
  // (and its floor and walls: a named variant may carry its own deck and walls, as its painting has them, 2026-11-30)
  const lookOf = (id, name) => {
    const base = RECIPES[id], w = nameWords(name), says = x => (x.words || []).some(t => w.indexOf(' ' + t + ' ') >= 0);
    if (!name || (base && says(base))) return null;
    const v = (VARIANTS[id] || []).find(says);
    return v && (v.deck || v.walls) ? Object.assign({}, v.deck ? { deck: v.deck } : null, v.walls ? { walls: v.walls } : null) : null;
  };
  const variantOf = (id, n, name) => {
    const base = RECIPES[id], v = VARIANTS[id] || [], w = nameWords(name), says = x => (x.words || []).some(t => w.indexOf(' ' + t + ' ') >= 0);
    if (name && base && says(base)) return base;
    const named = name && v.find(says);
    if (named) return Object.assign({}, base, named);
    const k = v.length && n ? n % (v.length + 1) : 0; return k ? Object.assign({}, base, v[k - 1]) : base;
  };

  /* THEMES: one palette for a whole station, so it reads as one place. Each room takes its family's floor and walls; corridors,
     hull and the inlay follow. A theme changes materials only: never a piece, so never what a room can do. */
  const FAMILY = { lounge: 'living', cozy: 'living', quarters: 'living', library: 'living', cafe: 'living', desks: 'work', meeting: 'work', lab: 'work', comms: 'work', workshop: 'heavy', works: 'heavy', storage: 'heavy', gym: 'heavy', games: 'play', garden: 'green' };
  for (const id of Object.keys(RECIPES)) if (!RECIPES[id].spare) RECIPES[id].spare = SPARES[FAMILY[id]] || SPARES.work;
  for (const id of Object.keys(RECIPES)) RECIPES[id].dress = dressOf(id);
  // (a variant painted with its own back-corner pieces: the medical bay's pharmacy and linen cabinets)
  // (and a variant painted with none of its family's dressing: the space rooms take their own corner piece, no plant, 2026-12-02)
  for (const id of Object.keys(VARIANTS)) for (const v of VARIANTS[id]) if (v.backCorner || v.dressAs) v.dress = Object.assign({}, dressOf(id), v.backCorner ? { backCorner: v.backCorner } : null, v.dressAs);
  // (the floor guide is a working room's mark: a lounge, a garden or an arcade with a safety line round its sofa reads as a depot.
  // A mess hall and a garden are the exceptions: their target paintings ring the tables and the citrus court with a faded
  // ochre line, 2026-11-28)
  for (const id of Object.keys(RECIPES)) if (id !== 'cafe' && id !== 'garden' && ['living', 'play', 'green'].indexOf(FAMILY[id]) >= 0) RECIPES[id].noGuide = true;
  for (const id of Object.keys(RECIPES)) if (SLOTS[id] || COLUMNS[id]) RECIPES[id].slots = Object.assign({}, SLOTS[id], COLUMNS[id] ? { column: COLUMNS[id] } : null);
  const THEMES = {
    noir: { plan: 'enfilade', name: 'Noir', about: 'black stone, oxblood walls, deep shadow and pools of lamplight', words: ['dark', 'moody', 'black', 'shadow', 'luxury', 'sleek', 'detective'], accent: 'oxblood', corridor: { style: 'onyx', mat: 'runner', walls: { style: 'onyx', mat: 'panelled' } }, hull: { mat: 'monocoque' },
      living: { deck: { style: 'onyx', mat: 'parquet' }, walls: { style: 'oxblood', mat: 'panelled' } }, work: { deck: { style: 'onyx', mat: 'basalt' }, walls: { style: 'oxblood', mat: 'acoustic' } }, heavy: { deck: { style: 'onyx', mat: 'slotted' }, walls: { style: 'onyx', mat: 'braced' } }, play: { deck: { style: 'oxblood', mat: 'hex' }, walls: { style: 'oxblood', mat: 'acoustic' } }, green: { deck: { style: 'moss', mat: 'turf' }, walls: { style: 'moss', mat: 'hedge' } } },
    observatory: { plan: 'pinwheel', name: 'Observatory', about: 'deep blue decks and viewport walls looking out on the stars', words: ['space', 'stars', 'starship', 'cosmic', 'astronomy', 'window', 'windows', 'view', 'celestial', 'galaxy'], accent: 'sapphire', corridor: { style: 'royal', mat: 'meshway', walls: { style: 'cobalt', mat: 'viewport' } }, hull: { mat: 'curtain' },
      living: { deck: { style: 'royal', mat: 'lunar' }, walls: { style: 'sapphire', mat: 'viewport' } }, work: { deck: { style: 'sapphire', mat: 'octile' }, walls: { style: 'royal', mat: 'viewport' } }, heavy: { deck: { style: 'cobalt', mat: 'maggrid' }, walls: { style: 'cobalt', mat: 'pressure' } }, play: { deck: { style: 'plum', mat: 'lunar' }, walls: { style: 'royal', mat: 'viewport' } }, green: { deck: { style: 'fern', mat: 'turf' }, walls: { style: 'fern', mat: 'viewport' } } },
    biolab: { plan: 'campus', name: 'Biolab', about: 'clean white ceramic, jade lines, a place of careful experiments', words: ['clean', 'white', 'clinical', 'hospital', 'science', 'sterile', 'medical', 'minimal'], accent: 'jade', corridor: { style: 'bone', mat: 'terrazzo', walls: { style: 'white', mat: 'service' } }, hull: { mat: 'ceramic' },
      living: { deck: { style: 'bone', mat: 'terrazzo' }, walls: { style: 'white', mat: 'plating' } }, work: { deck: { style: 'white', mat: 'ceramic' }, walls: { style: 'white', mat: 'service' } }, heavy: { deck: { style: 'ash', mat: 'tile' }, walls: { style: 'bone', mat: 'service' } }, play: { deck: { style: 'jade', mat: 'hex' }, walls: { style: 'white', mat: 'plating' } }, green: { deck: { style: 'meadow', mat: 'turf' }, walls: { style: 'meadow', mat: 'hedge' } } },
    neon: { plan: 'colony', name: 'Neon', about: 'plum and magenta decks that come alive under arcade light', words: ['cyberpunk', 'synthwave', 'vaporwave', 'arcade', 'club', 'nightclub', 'vibrant', 'purple', 'party', 'retro'], accent: 'magenta', corridor: { style: 'plum', mat: 'meshway', walls: { style: 'plum', mat: 'ribbed' } }, hull: { mat: 'thermal' },
      living: { deck: { style: 'plum', mat: 'parquet' }, walls: { style: 'magenta', mat: 'acoustic' } }, work: { deck: { style: 'royal', mat: 'hex' }, walls: { style: 'plum', mat: 'ribbed' } }, heavy: { deck: { style: 'onyx', mat: 'treadway' }, walls: { style: 'plum', mat: 'machinery' } }, play: { deck: { style: 'magenta', mat: 'hex' }, walls: { style: 'plum', mat: 'acoustic' } }, green: { deck: { style: 'jade', mat: 'turf' }, walls: { style: 'jade', mat: 'hedge' } } },
    timber: { plan: 'enfilade', name: 'Timber', about: 'warm wood floors and wainscot, a lodge among the stars', words: ['cozy', 'warm', 'wood', 'wooden', 'cabin', 'lodge', 'rustic', 'home', 'homely', 'autumn'], accent: 'honey', corridor: { style: 'walnut', mat: 'plank', walls: { style: 'walnut', mat: 'wainscot' } }, hull: { mat: 'timber' },
      living: { deck: { style: 'oak', mat: 'parquet' }, walls: { style: 'walnut', mat: 'wainscot' } }, work: { deck: { style: 'walnut', mat: 'plank' }, walls: { style: 'oak', mat: 'panelled' } }, heavy: { deck: { style: 'ember', mat: 'plank' }, walls: { style: 'ember', mat: 'courses' } }, play: { deck: { style: 'walnut', mat: 'parquet' }, walls: { style: 'honey', mat: 'wainscot' } }, green: { deck: { style: 'fern', mat: 'turf' }, walls: { style: 'fern', mat: 'hedge' } } },
    foundry: { plan: 'axis', name: 'Foundry', about: 'rust, copper and pipework, heavy industry with fire in it', words: ['industrial', 'factory', 'steampunk', 'rust', 'gritty', 'mechanical', 'engine', 'forge', 'dieselpunk'], accent: 'honey', corridor: { style: 'rust', mat: 'treadway', walls: { style: 'rust', mat: 'pipework' } }, hull: { mat: 'heatsink' },
      living: { deck: { style: 'copper', mat: 'plate' }, walls: { style: 'rust', mat: 'pipework' } }, work: { deck: { style: 'rust', mat: 'tread' }, walls: { style: 'copper', mat: 'machinery' } }, heavy: { deck: { style: 'rust', mat: 'cargo' }, walls: { style: 'copper', mat: 'radiator' } }, play: { deck: { style: 'oxblood', mat: 'plate' }, walls: { style: 'rust', mat: 'pipework' } }, green: { deck: { style: 'moss', mat: 'turf' }, walls: { style: 'rust', mat: 'pipework' } } },
    solarpunk: { plan: 'colony', name: 'Solarpunk', about: 'living walls, turf and warm light, a greenhouse people work in', words: ['green', 'nature', 'garden', 'plants', 'eco', 'organic', 'forest', 'jungle', 'botanical', 'greenhouse'], accent: 'meadow', corridor: { style: 'moss', mat: 'runner', walls: { style: 'verdant', mat: 'hedge' } }, hull: { mat: 'hedge' },
      living: { deck: { style: 'oak', mat: 'plank' }, walls: { style: 'verdant', mat: 'hedge' } }, work: { deck: { style: 'jade', mat: 'soft' }, walls: { style: 'oak', mat: 'wainscot' } }, heavy: { deck: { style: 'moss', mat: 'grate' }, walls: { style: 'moss', mat: 'hedge' } }, play: { deck: { style: 'fern', mat: 'soft' }, walls: { style: 'jade', mat: 'hedge' } }, green: { deck: { style: 'meadow', mat: 'turf' }, walls: { style: 'meadow', mat: 'hedge' } } },
    flagship: { plan: 'court', name: 'Flagship', about: 'sapphire command decks, bright flight lines, the bridge of a capital ship', words: ['navy', 'command', 'military', 'scifi', 'ship', 'bridge', 'blue', 'capital', 'fleet'], accent: 'royal', corridor: { style: 'cobalt', mat: 'flightdeck', walls: { style: 'cobalt', mat: 'bulkhead' } }, hull: { mat: 'station' },
      living: { deck: { style: 'sapphire', mat: 'panel' }, walls: { style: 'cobalt', mat: 'panelled' } }, work: { deck: { style: 'sapphire', mat: 'flightdeck' }, walls: { style: 'cobalt', mat: 'bulkhead' } }, heavy: { deck: { style: 'hull', mat: 'maggrid' }, walls: { style: 'cobalt', mat: 'pressure' } }, play: { deck: { style: 'royal', mat: 'hex' }, walls: { style: 'sapphire', mat: 'ribbed' } }, green: { deck: { style: 'fern', mat: 'turf' }, walls: { style: 'cobalt', mat: 'viewport' } } },
    brutalist: { plan: 'terrace', name: 'Brutalist', about: 'pale concrete terrazzo and ribbed walls, huge and calm', words: ['concrete', 'stone', 'minimalist', 'monumental', 'grey', 'gray', 'austere', 'modernist'], accent: 'oxblood', corridor: { style: 'concrete', mat: 'basalt', walls: { style: 'concrete', mat: 'braced' } }, hull: { mat: 'stone' },
      living: { deck: { style: 'limestone', mat: 'terrazzo' }, walls: { style: 'concrete', mat: 'ribbed' } }, work: { deck: { style: 'concrete', mat: 'basalt' }, walls: { style: 'limestone', mat: 'braced' } }, heavy: { deck: { style: 'hull', mat: 'basalt' }, walls: { style: 'hull', mat: 'braced' } }, play: { deck: { style: 'oxblood', mat: 'terrazzo' }, walls: { style: 'limestone', mat: 'ribbed' } }, green: { deck: { style: 'moss', mat: 'turf' }, walls: { style: 'concrete', mat: 'braced' } } },
  };
  /* THE ARCHITECTURES: how a station's rooms relate. The model picks one for the brief; a palette with no plan named takes its own. */
  const ARCHITECTURES = [
    { id: 'diamond', about: 'An even grid all round the main room with a corridor loop at its centre: formal, symmetrical, easy to grow.', suits: 'a civic or ceremonial station' },
    { id: 'concourse', about: 'One wide corridor off one side of the main room, rooms down both sides, a big room at the far end.', suits: 'a street of shops, a journey toward one big destination' },
    { id: 'axis', about: 'A corridor out of both ends of the main room, which stands amidships, rooms down both sides.', suits: 'a ship, a long and purposeful place' },
    { id: 'enfilade', about: 'No long corridors: each room opens into the next through a short passage, doubling back when the line runs long. You walk through everything.', suits: 'a private home, a gallery, a story told in sequence' },
    { id: 'colony', about: 'Grown: rooms of different sizes bud off one another near the middle, never quite in line.', suits: 'an organic, lived-in, unplanned place' },
    { id: 'campus', about: 'Separate pods standing apart, each a small plaza with rooms round it, on long bridges from the main room.', suits: 'teams that work apart, labs, things kept separate on purpose' },
    { id: 'pinwheel', about: 'Four off-centre corridors each carry their rooms to one side, so the plan turns around the main room.', suits: 'a station with energy, something that should not feel static' },
    { id: 'court', about: 'One big open square off the main room, with every room opening onto it: the biggest across it, the rest along its sides.', suits: 'a town square, a club, a flagship, people meeting by chance' },
    { id: 'terrace', about: 'Rooms stepping away from the main room in two diagonal flights, each overlapping the last by little more than its door.', suits: 'housing, a hillside, a bold diagonal silhouette' },
  ];
  const THEME_ORDER = Object.keys(THEMES);
  const lower = s => String(s == null ? '' : s).toLowerCase().trim();
  // a theme by its id, its name or a word in the Commander's own phrase ("moody cyberpunk"): null when nothing matches
  function resolveTheme(raw) {
    const n = lower(raw); if (!n) return null;
    if (THEMES[n]) return n;
    const ws = n.split(/[^a-z-]+/).filter(Boolean);
    for (const id of THEME_ORDER) if (ws.indexOf(id) >= 0) return id;
    let best = null, most = 0;
    for (const id of THEME_ORDER) { const n2 = THEMES[id].words.filter(w => ws.indexOf(w) >= 0).length; if (n2 > most) { most = n2; best = id; } }
    return best;
  }
  const themeMenu = () => THEME_ORDER.map(id => ({ id, name: THEMES[id].name, about: THEMES[id].about }));
  // a room style's record in a theme: its pieces as ever, its floor and walls the theme's
  function themed(rec, styleId, themeId) {
    const th = THEMES[themeId]; if (!rec || !th) return rec;
    const f = th[FAMILY[styleId] || 'work'];
    return Object.assign({}, rec, { deck: f.deck, walls: f.walls });
  }
  const themeOfKind = (themeId, kind) => { const th = THEMES[themeId]; if (!th) return null; return th[{ quarters: 'living', hab: 'work', bridge: 'work', lab: 'work', factory: 'heavy', storage: 'heavy' }[kind] || 'work']; };

  /* FROM A PREBUILD: a preset's rooms as a layout's rooms, so the model starts from a station that already works and designs on
     from it. A kit with a line stays a line (the preset's own, with its instructions); the rest become the whole-room style nearest
     what the kit was. Kit ids are StationTemplates' own. */
  const KIT_STYLE = { cozyLounge: 'lounge', reading: 'library', creative: 'desks', review: 'meeting', engineering: 'workshop', comms: 'comms', archive: 'library' };
  function prebuildRooms(T, presetId) {
    const ks = T && T.presetKits ? T.presetKits(presetId) : [], all = T && T.kits ? T.kits() : [];
    return ks.map(id => {
      const k = all.find(x => x.id === id); if (!k) return null;
      if (k.line) return { name: k.name, size: 'large', lines: [{ line: k.line.bp, name: k.line.label, staff: Object.keys(k.line.briefs || {}).map(role => ({ role, instructions: k.line.briefs[role] })) }] };
      return { name: k.name, style: KIT_STYLE[id] || 'lounge' };
    }).filter(Boolean);
  }

  /* THE DESIGN GUIDE: what station.map { guide: true } hands the model before a big design: how to think, not what to place. */
  const GUIDE = [
    'Start from the brief. Name in a sentence what this station is, who works in it and how it should feel; every choice below serves that sentence.',
    'Choose the architecture before the rooms: pattern is the biggest decision you make. The ring is one choice of nine, and rarely the most interesting: match it to the brief (the guide says what each suits).',
    'One palette: pick a theme and stay in it. Depart from it for one room at most, on purpose.',
    'One heart: every station has a room it is for. Make that room bigger (size large or { w, h }), give it the best spot, and let lesser rooms be small (a store, quarters). Rooms all one size read as a grid, not a place.',
    'Walk it: think of arriving from the bridge. What is seen first, where does the corridor lead the eye, what is at the end of it? Work rooms near the hub, quiet rooms further out, a line’s hall on a wing with room to grow.',
    'Compose in groups, never single pieces: a sofa on its rug with lamps at its ends, a table with its chairs. A piece standing alone in open floor reads as a mistake.',
    'A back wall has a rhythm: a centre piece framed by open wall, then matching pieces outward. North walls show their faces; a door there frames the view.',
    'A quarter to a third of a room’s floor should hold something. Under that it reads empty, over half it reads crowded. Leave a clear walk from each door to the room’s main group.',
    'Light makes the mood: something that glows beside each main group (arc_floorlight, a lamp on a table, a tank, a screen) so a room has pools of light and dark, not one flat wash.',
    'Small things stand on tables, never on the deck: mugs, papers, lamps, book stacks.',
    'Equipment is real: a desk, rack, dish or workbench gives the room’s agents a capability. Place what the room needs and no more; cosmetic pieces are free.',
    'Build, then judge: read the plan’s design review before building, look at the result, and refit what is wrong before you tell the Commander it is done. A review is advice, your eye decides.',
  ];

  const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const tileKey = (x, y) => x + ',' + y;

  /* the largest empty rectangle of a boolean grid (true = taken): the classic histogram sweep */
  function largestRect(grid, W, H) {
    const heights = new Array(W).fill(0);
    let best = null;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) heights[x] = grid[y][x] ? 0 : heights[x] + 1;
      const stack = [];
      for (let x = 0; x <= W; x++) {
        const h = x < W ? heights[x] : 0;
        let start = x;
        while (stack.length && stack[stack.length - 1][1] >= h) {
          const [s, sh] = stack.pop();
          const area = sh * (x - s);
          // ties go to the squarer space: a long sliver is a walkway, not a place to furnish
          if (sh && (!best || area > best.area || (area === best.area && Math.abs(sh - (x - s)) < Math.abs(best.h - best.w)))) best = { x: s, y: y - sh + 1, w: x - s, h: sh, area };
          start = s;
        }
        if (h) stack.push([start, h]);
      }
    }
    return best;
  }

  // Each centre group can have a matching pair of islands, a front workbench
  // and a smaller service unit. Only existing cosmetic props belong here.
  const WORK_AREAS = {
    holo_hero: {
      island: { w: 2, h: 2, p: [['pilot_station', 0, 0]] },
      bench: { w: 4, h: 2, p: [['tube_amp', 0, 0], ['watch_console', 1, 0], ['stool', 2, 1]] },
      service: { w: 1, h: 1, p: [['patch_panel', 0, 0]] },
    },
    plot_table: {
      island: { w: 3, h: 2, p: [['monitor_bank', 0, 0], ['tube_amp', 2, 0], ['stool', 0, 1]] },
      bench: { w: 4, h: 2, p: [['handset_pedestal', 0, 0], ['watch_console', 1, 0], ['stool', 2, 1]] },
      service: { w: 1, h: 1, p: [['receiver_cabinet', 0, 0]] },
    },
    tactical_core: {
      island: { w: 3, h: 2, p: [['duty_console_w', 0, 0]] },
      bench: { w: 4, h: 2, p: [['handset_pedestal', 0, 0], ['watch_console', 1, 0], ['operator_chair', 2, 1]] },
      service: { w: 1, h: 1, p: [['receiver_cabinet', 0, 0]] },
    },
    data_core_hero: {
      island: { w: 2, h: 1, p: [['patch_rack', 0, 0], ['cooling_tower', 1, 0]] },
      bench: { w: 4, h: 2, p: [['service_bench', 0, 0], ['patch_rack', 2, 0], ['cooling_tower', 3, 0], ['stool', 1, 1], ['steamvent', 3, 1]] },
      service: { w: 1, h: 1, p: [['transceiver_rack', 0, 0]] },
    },
    starmap_core: {
      island: { w: 2, h: 1, p: [['microscope_bench', 0, 0]] },
      bench: { w: 4, h: 2, p: [['wetprep_bench', 0, 0], ['stool', 1, 1]] },
      service: { w: 2, h: 1, p: [['belljar_cart', 0, 0]] },
    },
    scanner_core: {
      island: { w: 3, h: 2, p: [['vitals_cart', 0, 0], ['ward_bed', 1, 0], ['iv_stand', 2, 0]] },
      bench: { w: 4, h: 2, p: [['dressing_counter', 0, 0], ['stool', 1, 1]] },
      service: { w: 1, h: 1, p: [['oxygen_stand', 0, 0]] },
    },
    chem_core: {
      island: { w: 3, h: 1, p: [['fume_hood', 0, 0], ['reagent_cart', 2, 0]] },
      bench: { w: 4, h: 2, p: [['glassware_bench', 0, 0], ['eyewash', 3, 0], ['stool', 1, 1]] },
      service: { w: 1, h: 1, p: [['reagent_cabinet', 0, 0]] },
    },
    cryo_bank: {
      island: { w: 2, h: 1, p: [['cryo_pod_clear', 0, 0], ['cryo_pod_frost', 1, 0]] },
      bench: { w: 3, h: 2, p: [['revival_gurney', 0, 0], ['iv_stand', 1, 0], ['vitals_cart', 2, 0]] },
      service: { w: 1, h: 1, p: [['oxygen_stand', 0, 0]] },
    },
    weld_core: {
      island: { w: 1, h: 2, p: [['tool_carousel', 0, 0], ['tool_cart', 0, 1]] },
      bench: { w: 4, h: 2, p: [['weld_bench', 0, 0], ['cylinder_stand', 3, 0], ['stool', 1, 1], ['steamvent', 3, 1]] },
      service: { w: 1, h: 1, p: [['gas_cylinders', 0, 0]] },
    },
    schematic_core: {
      island: { w: 3, h: 1, p: [['pressure_tower', 0, 0], ['pump_bench', 1, 0]] },
      bench: { w: 4, h: 2, p: [['electronics_bench', 0, 0], ['power_cabinet', 3, 0], ['operator_chair', 1, 1]] },
      service: { w: 2, h: 1, p: [['valve_bench', 0, 0]] },
    },
    reactor_hero: {
      island: { w: 1, h: 1, p: [['pressure_tower', 0, 0]] },
      bench: { w: 4, h: 1, p: [['cooling_manifold', 0, 0], ['waveform_analyzer', 3, 0]] },
      service: { w: 2, h: 1, p: [['coolant_pump', 0, 0]] },
    },
    ls_plant: {
      island: { w: 1, h: 1, p: [['pressure_tower', 0, 0]] },
      bench: { w: 4, h: 1, p: [['pressure_regulator', 0, 0], ['valve_bench', 2, 0]] },
      service: { w: 1, h: 1, p: [['gas_cylinders', 0, 0]] },
    },
    decon_core: {
      island: { w: 3, h: 1, p: [['eva_suit_stand', 0, 0], ['helmet_locker', 2, 0]] },
      bench: { w: 4, h: 1, p: [['o2_rack', 0, 0], ['suit_bench', 2, 0]] },
      service: { w: 1, h: 1, p: [['tether_reel', 0, 0]] },
    },
    cargo_hero: {
      island: { w: 3, h: 1, p: [['case_pallet', 0, 0], ['grav_jack', 2, 0]] },
      bench: { w: 3, h: 2, p: [['lashing_cabinet', 0, 0], ['trunk_pallet', 1, 0], ['pallet_jack', 1, 1]] },
      service: { w: 2, h: 1, p: [['netted_cases', 0, 0]] },
    },
    packing_station: {
      island: { w: 3, h: 1, p: [['equipment_case', 0, 0], ['tool_cart', 2, 0]] },
      bench: { w: 3, h: 2, p: [['case_rack', 0, 0], ['pallet_jack', 0, 1]] },
      service: { w: 2, h: 1, p: [['parts_cabinet', 0, 0]] },
    },
    citrus_court: {
      island: { w: 2, h: 2, p: [['grow_tower', 0, 0], ['terrarium', 1, 0]] },
      bench: { w: 2, h: 2, p: [['grow_bed', 0, 0]] },
      service: { w: 2, h: 1, p: [['herb_rack', 0, 0]] },
    },
    range_core: {
      island: { w: 2, h: 1, p: [['coffee', 0, 0], ['quarters_minifridge', 1, 0]] },
      bench: { w: 3, h: 3, p: [['dinertable', 0, 0], ['dinerchair', 1, 2, 2]] },
      service: { w: 1, h: 1, p: [['tray_rack', 0, 0]] },
    },
    dining_hall: {
      island: { w: 2, h: 1, p: [['drinks_counter', 0, 0]] },
      bench: { w: 4, h: 1, p: [['serve_counter', 0, 0]] },
      service: { w: 1, h: 1, p: [['coffee', 0, 0]] },
    },
    quarters_commons: {
      island: { w: 2, h: 2, p: [['crew_cot', 0, 0], ['bedside_drawer', 1, 0]] },
      bench: { w: 3, h: 2, p: [['bunk', 0, 0], ['slim_locker', 2, 0]] },
      service: { w: 1, h: 1, p: [['slim_locker', 0, 0]] },
    },
    sofa_set: {
      island: { w: 3, h: 1, p: [['record_shelf', 0, 0], ['speaker', 2, 0]] },
      bench: { w: 3, h: 2, p: [['coffee_counter', 0, 0], ['stool', 1, 1]] },
      service: { w: 1, h: 1, p: [['holopet', 0, 0]] },
    },
    cozy_hearth: {
      island: { w: 3, h: 1, p: [['reading_shelf', 0, 0]] },
      bench: { w: 2, h: 1, p: [['blanket_chest', 0, 0], ['reading_chair', 1, 0]] },
      service: { w: 1, h: 1, p: [['library_ladder', 0, 0]] },
    },
    dev_pod: {
      island: { w: 1, h: 2, p: [['patch_panel', 0, 0], ['receiver_cabinet', 0, 1]] },
      bench: { w: 4, h: 2, p: [['electronics_bench', 0, 0], ['tool_cart', 3, 0], ['stool', 1, 1]] },
      service: { w: 2, h: 3, p: [['snack_bar', 0, 0]] },
    },
    desk_pool: {
      island: { w: 3, h: 1, p: [['filing_low', 0, 0]] },
      bench: { w: 4, h: 2, p: [['crew_desk', 0, 0], ['filing_tower', 3, 0], ['mesh_chair', 1, 1]] },
      service: { w: 1, h: 1, p: [['supply_cupboard', 0, 0]] },
    },
    boardroom_long: {
      island: { w: 3, h: 1, p: [['display_cabinet', 0, 0], ['lectern', 1, 0]] },
      bench: { w: 3, h: 1, p: [['walnut_credenza', 0, 0]] },
      service: { w: 1, h: 1, p: [['filing_tower', 0, 0]] },
    },
    billiard_hall: {
      island: { w: 2, h: 2, p: [['arcade', 0, 0], ['pinball', 1, 0]] },
      bench: { w: 2, h: 2, p: [['drinks_counter', 0, 0], ['stool', 1, 1]] },
      service: { w: 1, h: 1, p: [['gachapon', 0, 0]] },
    },
    study_hall: {
      island: { w: 2, h: 1, p: [['archive_shelf', 0, 0], ['library_ladder', 1, 0]] },
      bench: { w: 4, h: 1, p: [['archive_desk', 0, 0]] },
      service: { w: 2, h: 1, p: [['bookshelf', 0, 0]] },
    },
    lift_mat: {
      island: { w: 2, h: 2, p: [['exercise_bike', 0, 0], ['treadmill', 1, 0]] },
      bench: { w: 3, h: 1, p: [['rest_bench', 0, 0], ['plate_tree', 2, 0]] },
      service: { w: 1, h: 2, p: [['punchbag', 0, 0]] },
    },
    orrery_core: {
      island: { w: 2, h: 2, p: [['telescope_r', 0, 0], ['readout_pedestal', 1, 0]] },
      bench: { w: 4, h: 2, p: [['watch_console', 0, 0], ['tube_amp', 3, 0], ['stool', 1, 1]] },
      service: { w: 2, h: 1, p: [['inertial_gyro', 0, 0]] },
    },
    culture_core: {
      island: { w: 2, h: 2, p: [['grow_tower', 0, 0], ['terrarium', 1, 0]] },
      bench: { w: 4, h: 2, p: [['wetprep_bench', 0, 0], ['stool', 1, 1]] },
      service: { w: 2, h: 1, p: [['belljar_cart', 0, 0]] },
    },
    hydro_core: {
      island: { w: 2, h: 2, p: [['grow_tower', 0, 0], ['terrarium', 1, 0]] },
      bench: { w: 3, h: 2, p: [['hydro_bed', 0, 0], ['stool', 1, 1]] },
      service: { w: 2, h: 1, p: [['herb_rack', 0, 0]] },
    }
  };

  /* PAINTED TWINS (2026-11-30): where a work-room painting stands a different piece of the same size on the other side of the room,
     the mirrored unit takes that piece (the engineering room's pump bench west, its valve bench east). */
  // (the painted desks were drawn at 0.6 of their painted size on 2026-12-01 to stand at the crew's scale: a twin shrank with its pair)
  const PAIRS = {};
  [['pump_bench', 'valve_bench'], ['spanner_rack', 'valve_board'], ['stock_rack', 'sheet_rack'], ['inspect_bench', 'finish_bench'], ['duty_console_w', 'duty_console_e'],
    ['server_cab_w', 'server_cab_e'], ['telemetry_console_w', 'telemetry_console_e'], ['tech_desk', 'proof_desk'], ['mineral_bench', 'wetprep_bench'],
    ['crystal_cabinet', 'sample_fridge'], ['pharmacy_cabinet', 'linen_cabinet'], ['dressing_counter', 'tray_counter'], ['archive_desk', 'sorting_desk'],
    ['situation_monitor', 'traffic_monitor'], ['reagent_cart', 'eyewash'], ['server_closet', 'snack_bar'], ['dev_beanbag', 'olive_lounge_chair'], ['arch_whiteboard', 'build_board'], ['test_bench', 'build_bench']].forEach(([a, b]) => { PAIRS[a] = b; PAIRS[b] = a; });
  /* COMPOSE a room. c: { R, S, doors, occ, belts, reserve, add, blocks, twinOf, recipe, seed }. add/blocks are the dresser's own, so
     every placing rule (a desk's seat row, a doorway's lane, what stands on what) holds exactly as it does for any other piece. */
  const CABINS = {
    range_core: { hero: [5, 3, 8, 2], secondary: ['booth_pair', 'booth'], p: [
      ['plate_shelf', 1, 0], ['viewport', 7, 0], ['plate_shelf', 11, 0], ['deck_light', 7, 7], ['deck_light', 10, 7],
      ['deck_light', 6, 10], ['deck_light', 11, 10], ['spice_shelf', 0, 0], ['prep_counter', 1, 0],
      ['bread_oven', 4, 0], ['finish_counter', 7, 0], ['rinse_sink', 10, 0], ['dishwasher', 12, 0],
      ['crockery_cupboard', 13, 0], ['coldstore_door', 15, 0], ['hydro_herb_rack', 17, 1], ['veg_bins', 0, 4],
      ['herb_rack', 1, 3], ['range_island', 5, 3], ['coffee_counter', 14, 3], ['quarters_vending', 17, 4],
      ['serving_pass', 2, 5], ['tray_rack', 6, 5], ['bar', 12, 5], ['stool', 12, 6], ['stool', 14, 6],
      ['booth', 0, 7, 3], ['loungetable', 1, 7, 3, ['mug']], ['booth', 2, 7, 1], ['monstera', 0, 10],
      ['dinerchair', 3, 7, 3], ['industrial_roundtable', 4, 7, 0, ['mug', 'radio']], ['dinerchair', 6, 7, 1],
      ['sidetable', 4, 9, 0, ['desklamp']], ['tray_rack', 2, 6], ['booth', 15, 8, 3], ['loungetable', 16, 8, 3, ['mug']],
      ['booth', 17, 8, 1], ['dinerchair', 11, 8, 3], ['industrial_roundtable', 12, 8, 0, ['coffee', 'mug']],
      ['dinerchair', 14, 8, 1], ['industrial_planter', 12, 10], ['plant', 14, 10],
    ] },
    quarters_commons: { hero: [6, 3, 6, 4], secondary: ['bunk_bay', 'bunk'], p: [
      ['viewport', 6, 0], ['rug', 0, 3], ['rug', 13, 4], ['small_viewport', 15, 0], ['wall_sconce', 5, 0],
      ['wall_sconce', 10, 0], ['floral_rug', 5, 2], ['deck_light', 6, 10], ['deck_light', 11, 10],
      ['plant_bookcase', 0, 0], ['slim_locker', 2, 0], ['quarters_lockerbank', 3, 0], ['sidetable', 6, 0, 0, ['lavalamp']],
      ['washstand', 7, 0], ['towel_cubby', 10, 0], ['shower_pod', 12, 0], ['shower_pod', 13, 0],
      ['card_catalog_tall', 14, 0], ['study_desk', 15, 0], ['brass_floorlamp', 17, 0], ['bunk', 0, 2],
      ['sidetable', 2, 2, 0, ['desklamp']], ['bunk', 3, 2], ['blanket_chest', 2, 3], ['guitar', 5, 2],
      ['brass_floorlamp', 1, 5], ['stool', 15, 2], ['crew_cot', 13, 3], ['bedside_drawer', 14, 3],
      ['crew_cot', 15, 3], ['book_cubby', 16, 3], ['oak_bookcase', 17, 3], ['sidetable', 14, 4, 0, ['radio']],
      ['beanbag', 6, 3], ['podchair', 6, 4, 3], ['beanbag', 8, 3], ['monstera', 10, 3], ['longtable', 7, 4, 0, ['modelship', 'mug']],
      ['podchair', 10, 4, 1], ['holopet', 5, 5], ['beanbag', 6, 6], ['sidetable', 7, 6, 0, ['bookstack']],
      ['beanbag', 8, 6], ['recliner', 10, 6], ['bunk', 0, 6], ['sidetable', 2, 6, 0, ['figurine']],
      ['bunk', 3, 6], ['bedside_drawer', 2, 7], ['industrial_planter', 0, 9], ['blanket_chest', 0, 10],
      ['lowtable', 3, 9, 0, ['bookstack', 'desklamp', 'radio']], ['chair', 4, 10, 2], ['bunk', 13, 6],
      ['sidetable', 15, 6, 0, ['desklamp']], ['bunk', 16, 6], ['sidetable', 15, 7, 0, ['mug']], ['tallplant', 12, 9],
      ['writing_bureau', 13, 9], ['chair', 14, 10, 2], ['quarters_minifridge', 16, 9], ['sidetable', 17, 9, 0, ['coffee']],
    ] },
    sofa_set: { hero: [5, 1, 7, 6], secondary: ['pool_table', 'quarters_pooltable'], p: [
      ['small_viewport', 2, 0], ['viewport', 9, 0], ['floral_rug', 4, 1], ['rug_large', 12, 3], ['rug', 1, 7],
      ['deck_light', 6, 10], ['deck_light', 11, 10], ['plant_bookcase', 0, 0], ['record_shelf', 2, 0],
      ['grand_jukebox', 4, 0], ['speaker', 5, 0], ['tv', 6, 0], ['speaker', 9, 0], ['aquarium_cabinet', 10, 0],
      ['tallplant', 13, 0], ['arcade_racer', 14, 0], ['arcade_rocket', 15, 0], ['pinball', 16, 0],
      ['quarters_vending', 17, 0], ['brass_floorlamp', 0, 1], ['lowtable', 2, 2, 3, ['radio', 'mug']],
      ['recliner_r', 1, 3], ['recliner', 3, 3], ['sidetable', 5, 2, 0, ['lavalamp']], ['beanbag', 9, 2],
      ['longtable', 6, 3, 0, ['bookstack', 'mug', 'figurine']], ['tallplant', 4, 4], ['sidetable', 10, 4, 0, ['plasmaglobe']],
      ['couch', 5, 5], ['cue_rack', 13, 3], ['quarters_pooltable', 14, 4], ['stool', 13, 6], ['stool', 16, 6],
      ['sidetable', 17, 6, 0, ['mug']], ['jukebox', 0, 6], ['guitar', 1, 5], ['gigs_amp', 1, 6],
      ['record_shelf', 2, 6], ['brass_floorlamp', 11, 1], ['brass_floorlamp', 0, 8], ['beanbag', 1, 8],
      ['loungetable', 2, 8, 0, ['desklamp', 'mug']], ['olive_lounge_chair', 4, 8], ['holopet', 5, 7],
      ['industrial_planter', 0, 10], ['plant', 4, 10], ['quarters_minifridge', 12, 8], ['bar', 13, 8],
      ['sidetable', 17, 8, 0, ['coffee']], ['stool', 14, 9], ['monstera', 12, 10], ['plant', 17, 10],
    ] },
    hydro_core: { hero: [5, 3, 8, 4], secondary: ['potting_corner', 'potting_bench'], p: [
      ['viewport', 3, 0], ['waveform_panel', 7, 0], ['viewport', 12, 0], ['floor_grille', 9, 9],
      ['deck_light', 11, 4], ['deck_light', 6, 4], ['deck_light', 6, 10], ['deck_light', 11, 10],
      ['floor_grille', 7, 7], ['floor_grate', 13, 2], ['floor_grate', 3, 2], ['grow_tower', 0, 0],
      ['herb_rack', 1, 0], ['lettuce_trough', 3, 0], ['pump_cabinet', 7, 0], ['water_tanks', 11, 0],
      ['herb_rack', 13, 0], ['grow_tower', 15, 0], ['grow_tower', 16, 0], ['plant', 17, 0], ['tree_planter', 0, 2],
      ['monstera', 2, 3], ['grow_tower', 4, 3], ['hydro_bed', 5, 3], ['atmo_analyzer', 8, 3], ['hydro_bed', 9, 3],
      ['grow_tower', 12, 3], ['grow_bed', 5, 5], ['brassica_bed', 7, 5], ['grow_bed', 9, 5], ['watering_can', 3, 5],
      ['grow_bed', 12, 6], ['citrus_planter', 14, 3], ['hydro_bed', 14, 5], ['garden_bench_w', 0, 5],
      ['brass_floorlamp', 3, 6], ['hydro_herb_rack', 17, 4], ['grow_bed', 1, 5], ['potting_bench', 1, 8],
      ['watering_can', 4, 8], ['chair', 2, 9, 2], ['terrarium', 5, 8], ['plant', 0, 10], ['industrial_planter', 4, 10],
      ['glasstable', 12, 8, 0, ['microscope', 'vial_rack', 'plant']], ['plant', 12, 10], ['garden_bench_e', 17, 7],
      ['plant', 16, 10],
    ] },
    weld_core: { hero: [5, 3, 8, 3], secondary: ['fab_corner', 'inspect_bench'], p: [
      ['socket_board', 6, 0], ['pegboard', 8, 0], ['spanner_rack', 1, 0], ['hazardpad', 2, 4], ['hazardpad', 8, 4],
      ['floor_vent_sq', 0, 7], ['cable_tray', 5, 7], ['industrial_cabletray', 10, 8], ['floor_grate', 13, 5],
      ['cablerun', 4, 4], ['deck_light', 6, 10], ['deck_light', 11, 10], ['stock_rack', 0, 0], ['tool_locker_pair', 1, 0],
      ['hydraulic_press', 3, 0], ['die_rack', 6, 0], ['weld_bench', 8, 0], ['cnc_mill', 11, 0], ['tool_carousel', 15, 0],
      ['sheet_rack', 16, 0], ['gas_cylinders', 17, 1], ['cable_reel', 0, 2], ['tool_chest', 1, 3],
      ['parts_bench', 2, 3], ['weld_robot', 6, 3], ['jig_table', 8, 3], ['robot_arm', 10, 3], ['operator_terminal', 5, 4],
      ['control_pedestal', 12, 4], ['longtable', 8, 6, 0, ['gigs_partsbin', 'industrial_toolcaddy']],
      ['tool_cart', 11, 6], ['pallet_jack', 3, 7], ['sidetable', 5, 6, 0, ['toolbox']], ['cylinder_stand', 0, 5],
      ['freight_pallet', 1, 6], ['duty_console_e', 14, 3], ['longtable', 16, 5, 3, ['toolbox', 'desk_monitor']],
      ['gas_cylinders', 17, 5], ['inspect_bench', 13, 7], ['bit_chest', 0, 9], ['inspect_bench', 1, 9],
      ['parts_shelf', 4, 9], ['equipment_case', 12, 9], ['netted_cases', 15, 10], ['gas_cylinders', 0, 10],
      ['tool_cart', 17, 10],
    ] },
    culture_core: { hero: [5, 3, 8, 4], secondary: ['micro_corner', 'microscope_desk'], p: [
      ['waveform_panel', 3, 0], ['waveform_panel', 8, 0], ['small_viewport', 12, 0], ['floor_grille', 7, 7],
      ['floor_vent_sq', 12, 7], ['deck_light', 6, 10], ['deck_light', 11, 10], ['floor_vent_sq', 4, 5],
      ['floor_grate', 12, 5], ['industrial_floorvent', 11, 2], ['reagent_cabinet', 0, 0], ['specimen_shelf', 1, 0],
      ['glassware_bench', 3, 0], ['sample_fridge', 6, 0], ['assay_console', 8, 0], ['fume_hood', 12, 0],
      ['specimen_shelf', 14, 0], ['incubator', 16, 0], ['incubator', 17, 0], ['solvent_cabinets', 0, 3],
      ['microscope_desk', 2, 3], ['duty_console_w', 0, 7], ['belljar_cart', 2, 6], ['loungetable', 4, 8, 0, ['research_papers']],
      ['chair', 4, 9, 2], ['incubator', 6, 3], ['vat', 7, 3], ['incubator', 10, 3], ['control_pedestal', 5, 4],
      ['control_pedestal', 11, 4], ['glasstable', 7, 6, 0, ['microscope', 'vial_rack', 'desk_monitor']],
      ['reagent_cart', 6, 6], ['stool', 10, 6], ['mineral_bench', 13, 3], ['research_samplecart', 13, 4],
      ['glasstable', 13, 6, 3, ['microscope', 'desk_monitor']], ['chem_fridge', 17, 3], ['desk', 16, 5, 1],
      ['longtable', 12, 9, 0, ['microscope', 'research_papers']], ['stool', 14, 10], ['belljar_cart', 16, 9],
      ['industrial_planter', 0, 10], ['reagent_cart', 11, 7],
    ] },
    scanner_core: { hero: [6, 3, 6, 4], secondary: ['nurse_corner', 'nurse_desk'], p: [
      ['surgical_light', 4, 0], ['surgical_light', 9, 0], ['surgical_light', 14, 0], ['hazardpad', 8, 5],
      ['decal_medcross', 7, 7], ['deck_light', 6, 10], ['deck_light', 11, 10], ['floor_grate', 5, 4],
      ['floor_grate', 12, 3], ['deck_light', 3, 8], ['deck_light', 14, 8], ['pharmacy_cabinet', 0, 0],
      ['sterilizer_cabinet', 2, 0], ['dressing_counter', 4, 0], ['oxygen_stand', 8, 0], ['vitals_tower', 9, 0],
      ['oxygen_stand', 10, 0], ['tray_counter', 11, 0], ['blood_analyzer', 15, 0], ['linen_cabinet', 16, 0],
      ['oxygen_stand', 0, 2], ['ward_bed', 1, 2], ['bedside_drawer', 2, 2], ['ward_bed', 3, 2], ['iv_stand', 4, 2],
      ['vitals_cart', 0, 3], ['scanner_cart', 5, 3], ['diag_scanner', 7, 3], ['vitals_console', 9, 3],
      ['glasstable', 6, 6, 0, ['vial_rack', 'microscope', 'desk_monitor']], ['stool', 9, 6], ['scanner_cart', 11, 6],
      ['glasstable', 12, 2, 3, ['vial_rack', 'mug']], ['iv_stand', 13, 2], ['ward_bed', 14, 2], ['bedside_drawer', 15, 2],
      ['ward_bed', 16, 2], ['oxygen_stand', 17, 2], ['vitals_cart', 17, 3], ['bunk', 0, 6], ['sidetable', 2, 6, 0, ['vial_rack']],
      ['vitals_tower', 3, 6], ['water_cooler', 0, 9], ['nurse_desk', 2, 9], ['plant', 5, 9], ['medbed', 14, 6],
      ['oxygen_stand', 16, 6], ['iv_stand', 13, 6], ['scanner_cart', 17, 6], ['duty_console_e', 13, 9],
      ['chair', 12, 10, 3], ['towel_cubby', 16, 7], ['industrial_planter', 0, 10],
    ] },
    holo_hero: { hero: [5, 3, 8, 4], secondary: ['desk_nook', 'desk'], p: [
      ['helm_viewport', 5, 0], ['attitude_panel', 2, 0], ['nav_relay', 14, 0], ['floor_grille', 8, 6],
      ['industrial_floorvent', 3, 10], ['industrial_floorvent', 13, 10], ['floor_grate', 5, 4], ['floor_grate', 13, 4],
      ['deck_light', 6, 8], ['deck_light', 11, 8], ['deck_light', 6, 10], ['deck_light', 11, 10],
      ['cable_tray', 1, 5], ['cable_tray', 14, 5], ['deck_light', 8, 3], ['deck_light', 10, 3], ['floor_grille', 8, 9],
      ['server_cab_w', 0, 0], ['transceiver_rack', 1, 0], ['antenna_amp', 2, 0], ['inertial_gyro', 4, 0],
      ['helm_console', 6, 0], ['copilot_console', 9, 0], ['inertial_gyro', 12, 0], ['antenna_amp', 14, 0],
      ['transceiver_rack', 16, 0], ['server_cab_e', 17, 0], ['patch_rack', 0, 2], ['duty_console_w', 1, 2],
      ['podchair', 4, 3, 1], ['duty_console_e', 14, 2], ['transceiver_rack', 17, 2], ['podchair', 13, 3, 3],
      ['telemetry_console_w', 0, 5], ['chair', 2, 6, 1], ['telemetry_console_e', 16, 5], ['chair', 15, 6, 3],
      ['pilot_station', 6, 3], ['holo_table', 8, 4], ['pilot_station', 11, 3], ['podchair', 6, 6, 3],
      ['podchair', 12, 6, 1], ['desk', 3, 6, 3], ['desk', 14, 6, 1], ['flight_recorder', 0, 9], ['flight_recorder', 16, 9],
      ['sidetable', 5, 9, 0, ['radio']], ['sidetable', 12, 9, 0, ['desklamp']],
    ] },
  };

  // Standard 18 × 11 rooms. Each group uses the catalog's own facings.
  // A fifth field lists items along the host, from left to right or back to front.
  // Other sizes, occupied rooms and doorways through a central group use the
  // flexible composer below. Never reserve a path or invent an extra seat here.
  function furnishCabin(c, plan) {
    const { R, S, add, existing, belts, reserve, placed, recipe } = c;
    if (!plan || (existing && existing.length) || R.x2 - R.x1 !== 17 || R.y2 - R.y1 !== 10) return null;
    // Pass-through rooms must retain space on the other walls for the
    // neighbouring hallways, including after a whole-station rearrangement.
    if (c.doors.some(d => d.dx !== c.doors[0].dx || d.dy !== c.doors[0].dy)) return null;
    const [hx, hy, w, h] = plan.hero;
    const x = R.x1 + hx, y = R.y1 + hy;
    for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) {
      if (reserve.has(tileKey(u, v)) || belts[tileKey(u, v)]) return null;
    }
    // Preserve directional furniture only where the catalog has the matched art.
    // The classic desktop does not have a side view.
    if (plan.p.some(([t, , , r]) => r && S.facings && !S.facings(t).includes(r))) return null;
    const start = placed.length;
    for (const [t, dx, dy, r, top] of plan.p) {
      const px = R.x1 + dx, py = R.y1 + dy;
      if (!add(t, px, py, r || 0) || !top) continue;
      const host = placed[placed.length - 1];
      let d = 0;
      for (const item of top) {
        const s = S.spec(item);
        if (!s) continue;
        const tx = px + ((r & 1) ? 0 : d), ty = py + ((r & 1) ? d : 0);
        if (tx + s.w <= px + host.w && ty + s.h <= py + host.h) add(item, tx, ty, 0);
        d += r & 1 ? s.h : s.w;
      }
    }
    if (!recipe.noGuide && !plan.p.some(([t]) => /rug/.test(t))) {
      // Floor paint goes over grates. Restore their occupancy even if the
      // guide cannot stand here (e.g. a belt crosses its boundary).
      const old = [];
      for (let j = y - 1; j <= y + h; j++) for (let i = x - 1; i <= x + w; i++) {
        const k = tileKey(i, j);
        if (c.occ.get(k) === 'flat') { old.push(k); c.occ.delete(k); }
      }
      add('floor_guide', x - 1, y - 1, 0, { w: w + 2, h: h + 2 });
      for (const k of old) c.occ.set(k, 'flat');
    }
    const groups = [recipe.hero[0]], [secondary, anchor] = plan.secondary;
    if (placed.slice(start).some(p => p.t === anchor)) groups.push(secondary);
    return { hero: { x, y, w, h }, paint: [], groups, added: placed.length - start };
  }

  function compose(c) {
    const cabin = furnishCabin(c, CABINS[c.recipe.hero && c.recipe.hero[0]]);
    if (cabin) return cabin;
    const { R, S, doors, occ, belts, reserve, add, blocks, twinOf, recipe, seed } = c;
    const W = R.x2 - R.x1 + 1, H = R.y2 - R.y1 + 1, area = W * H, placedBefore = c.placed.length;
    const northDoors = doors.filter(d => d.dy > 0), mid = R.x1 + ((W - 1) >> 1);
    // the walk from each doorway to the heart of the room stays open: floor nobody furnishes. It is laid once the hero stands, and
    // stops at the hero's edge, so the room's centre holds its reason to exist and not an empty crossing
    const lane = new Set();
    const layLanes = hero => {
      const tx = hero ? Math.min(Math.max((R.x1 + R.x2) >> 1, hero.x - 1), hero.x + hero.w) : (R.x1 + R.x2) >> 1, ty = hero ? Math.min(Math.max((R.y1 + R.y2) >> 1, hero.y - 1), hero.y + hero.h) : (R.y1 + R.y2) >> 1;
      const inHero = (x, y) => hero && x >= hero.x && x < hero.x + hero.w && y >= hero.y && y < hero.y + hero.h;
      for (const d of doors) {
        let x = d.x, y = d.y, guard = 0;
        while (guard++ < 200 && (x !== tx || y !== ty)) {
          lane.add(tileKey(x, y));
          let nx = x, ny = y;
          if (d.dy && y !== ty) ny += Math.sign(ty - y); else if (d.dx && x !== tx) nx += Math.sign(tx - x); else if (y !== ty) ny += Math.sign(ty - y); else nx += Math.sign(tx - x);
          if (inHero(nx, ny)) break;
          x = nx; y = ny;
        }
      }
    };
    // the front wall keeps a stretch at its middle clear: a room furnished wall to wall could never take another hallway. (The side
    // walls kept one too, until the units against them, 2026-11-27: those keep any three tiles in a row clear instead, keepsWallRun.)
    const midX = (R.x1 + R.x2) >> 1;
    for (let k = -2; k <= 1; k++) lane.add(tileKey(midX + k, R.y2));
    const northSlot = (x, w) => recipe.back && recipe.back.centre ? false : x <= midX + 1 && x + w - 1 >= midX - 2;
    const freeOf = (sp, x, y) => {
      if (blocks(sp, x, y)) return false;
      if (sp.blocks === false) return true;
      for (let yy = y; yy < y + sp.h; yy++) for (let xx = x; xx < x + sp.w; xx++) if (lane.has(tileKey(xx, yy))) return false;
      return true;
    };
    // (a piece that MAY stand on a table, a plant or a tool box, is never refused by what already stands on a tile: the dresser
    // assumes its table is there. Anything stood on the deck by the dense passes below asks this as well.)
    const bare = (sp, x, y) => { for (let yy = y; yy < y + sp.h; yy++) for (let xx = x; xx < x + sp.w; xx++) { const o = occ.get(tileKey(xx, yy)); if (o && o !== 'flat') return false; } return true; };
    const standsAt = (sp, x, y) => freeOf(sp, x, y) && bare(sp, x, y);
    // ---- the back wall: a centre piece, then the motif walked outward both ways, so it reads as one composed wall
    let depth = 0;
    const backRow = sp => R.y1;
    const back = recipe.back || {};
    const clearsNorthDoor = (x, w) => !northSlot(x, w) && !northDoors.some(d => d.x >= x - 1 && d.x <= x + w);
    const centre = (back.centre || []).map(t => S.spec(t)).filter(Boolean), cw = centre.reduce((n, s) => n + s.w, 0);
    let spanL = mid + 1, spanR = mid;
    if (centre.length) {
      // (a centre the painting stands dead centre keeps there or gives way to a north doorway: the server room's manifold, 2026-11-30)
      const offs = [0]; for (let k = 1; k < W && !back.fixed; k++) offs.push(-k, k);
      const types = (back.centre || []).filter(t => S.spec(t));
      for (const o of offs) {
        const x0 = R.x1 + ((W - cw) >> 1) + o;
        if (x0 < R.x1 + 1 || x0 + cw - 1 > R.x2 - 1 || !clearsNorthDoor(x0, cw)) continue;
        let x = x0, fits = true;
        for (const sp of centre) { if (!freeOf(sp, x, backRow(sp))) { fits = false; break; } x += sp.w; }
        if (!fits) continue;
        x = x0;
        types.forEach(t => { const sp = S.spec(t); if (add(t, x, backRow(sp), 0)) depth = Math.max(depth, sp.h); x += sp.w; });
        spanL = x0; spanR = x0 + cw - 1;
        // (what hangs over the centre run, centred on it: his target desks, meeting room and comms room, 2026-11-28)
        const over = (back.over || []).filter(t => S.spec(t)), ow = over.reduce((n, t) => n + S.spec(t).w, 0);
        if (ow && ow <= cw + 2) { let ox = x0 + Math.floor((cw - ow) / 2); for (const t of over) { add(t, ox, R.y1, 0); ox += S.spec(t).w; } }
        break;
      }
    }
    // (a centre run a north door took stands its door pieces either side of the doorway instead: a meeting room whose screen
    // wall is a door keeps its display cabinets beside it, 2026-11-29)
    const lostCentre = centre.length && spanL > spanR && back.doorMotif;
    const gap = back.tight ? 0 : 1, motif = ((lostCentre ? back.doorMotif : back.motif) || []).filter(t => S.spec(t));
    // (2026-11-24: the wall either side of a centre piece stayed open for three tiles, as a frame and as somewhere a hallway
    // could still open. The standard is a wall with no bare stretch in it: one tile of frame, none when the pieces stand tight.)
    const frame = centre.length ? gap : 0, dress = recipe.dress || {};
    let xl = spanL - 1 - frame, xr = spanR + 1 + frame;
    /* THE BACK CORNERS (2026-11-27, from his reference rooms, piece by piece): a plant in each back corner and the style's corner
       piece beside it (a lab's capsule one side and its specimen shelf the other: the same size, so the wall balances), then a
       window's width of open wall before the centre group. That open stretch is the one place a hallway can still come in from
       the north, and a window hung over it makes it read as wall that was meant, not as wall nobody furnished. */
    let cl = R.x1, cr = R.x2;
    if (recipe.back && !back.fill && !back.sides) {
      const pt = dress.corner || 'tallplant', ps = S.spec(pt);
      // (not over a side column: a plant boxed in by the corner piece and the column's first unit could never be walked up to)
      if (ps && ps.w === 1 && !(recipe.slots && recipe.slots.column) && clearsNorthDoor(R.x1, 1) && clearsNorthDoor(R.x2, 1) && standsAt(ps, R.x1, R.y1) && standsAt(ps, R.x2, R.y1) && R.x2 - R.x1 >= 8) {
        add(pt, R.x1, R.y1, 0); add(pt, R.x2, R.y1, 0); cl = R.x1 + 1; cr = R.x2 - 1;
      }
      const [lt, rt] = [(dress.backCorner || [])[0], (dress.backCorner || [])[1] || (dress.backCorner || [])[0]];
      const ls = lt && S.spec(lt), rs = rt && S.spec(rt);
      if (ls && rs && ls.w === rs.w && cr - cl + 1 - 2 * ls.w >= cw + 6 && clearsNorthDoor(cl, ls.w) && clearsNorthDoor(cr - rs.w + 1, rs.w) && standsAt(ls, cl, R.y1) && standsAt(rs, cr - rs.w + 1, R.y1)) {
        add(lt, cl, R.y1, 0); add(rt, cr - rs.w + 1, R.y1, 0); cl += ls.w; cr -= rs.w;
        depth = Math.max(depth, ls.h, rs.h);
      }
    }
    // a motif walked out from the centre stops a window short of the corner pieces (four tiles, three when the wall is short)
    // (a style whose painting runs its machines nearer the corner says how near: his target arcade, 2026-11-29)
    // (a wall a north door already opens takes its pieces on toward the corners: his reference engineering room, 2026-11-30)
    const openRun = back.run != null ? back.run : northDoors.length ? 1 : Math.min(xl - cl + 1, cr - xr + 1) >= 4 ? 4 : 3;
    const shortOfCorners = (sp, x) => x >= cl + openRun && x + sp.w - 1 <= cr - openRun;
    // a list walked outward both ways: left of what stands, then its mirror on the right; a doorway's lane steps the run past it
    const walkWall = (list, limit, fits) => {
      for (let i = 0, misses = 0; list.length && i < limit && misses < list.length; i++) {
        const t = list[i % list.length], sp = S.spec(t);
        if (!sp) break;
        let moved = false;
        // (a wall with no doorway in it takes each piece as a mirrored PAIR, or not at all: the quarters stood one bunk right of its
        // galley and none left, which reads as a mistake, 2026-11-28)
        if (!northDoors.length) {
          for (let step = 0; step < 6 && xl - sp.w + 1 >= R.x1 + (back.toCorner ? 0 : 1); step++) {
            const px = xl - sp.w + 1, mx = R.x1 + R.x2 - px - sp.w + 1;
            if (mx > px + sp.w - 1 && clearsNorthDoor(px, sp.w) && clearsNorthDoor(mx, sp.w) && fits(sp, px, backRow(sp)) && fits(sp, mx, backRow(sp)) && add(t, px, backRow(sp), 0)) {
              add(t, mx, backRow(sp), 0); depth = Math.max(depth, sp.h); xl = px - 1 - gap; xr = Math.max(xr, mx + sp.w + gap); moved = true; break;
            }
            xl--;
          }
          if (moved) misses = 0; else if (limit <= list.length) break; else misses++;
          continue;
        }
        for (let step = 0; step < 6 && xl - sp.w + 1 >= R.x1 + 1; step++) {
          const px = xl - sp.w + 1;
          if (clearsNorthDoor(px, sp.w) && fits(sp, px, backRow(sp)) && add(t, px, backRow(sp), 0)) { depth = Math.max(depth, sp.h); xl = px - 1 - gap; moved = true; break; }
          xl--;
        }
        for (let step = 0; step < 6 && xr + sp.w - 1 <= R.x2 - 1; step++) {
          if (clearsNorthDoor(xr, sp.w) && fits(sp, xr, backRow(sp)) && add(t, xr, backRow(sp), 0)) { depth = Math.max(depth, sp.h); xr = xr + sp.w + gap; moved = true; break; }
          xr++;
        }
        if (moved) misses = 0; else if (limit <= list.length) break; else misses++;
      }
    };
    // (a motif that is not meant to run wall to wall stops three tiles short of each corner, like the dressing after it: a wall
    // furnished corner to corner can never take a hallway north)
    /* A BACK WALL PAINTED SIDE BY SIDE (2026-11-30, the work rooms painted for him): each side's pieces from its corner inward, as the
       painting stands them, left and right different, up to a north doorway or the middle. A name with '@' hangs on the wall over
       the next pieces instead of standing. Without a doorway the middle keeps three open tiles, where a hallway can still come in. */
    if (back.sides) {
      const half = (R.x2 - R.x1 + 1 - 3) >> 1, hung = [];
      back.sides.forEach((list, right) => {
        let x = right ? R.x2 : R.x1, used = 0;
        // (a piece marked '?' gives way first when the side is short of its doorway: the code lab keeps its boards and benches
        // and loses its lockers, 2026-11-30)
        let room = 0; while (room < half && clearsNorthDoor(right ? R.x2 - room : R.x1, room + 1)) room++;
        const wide = n => { if (n === '|') return 1; const sp = S.spec(n.replace(/^[?@]+/, '')); return sp && n.indexOf('@') < 0 ? sp.w : 0; };
        list = list.slice();
        while (list.reduce((a, n) => a + wide(n), 0) > room && list.some(n => n[0] === '?')) list.splice(list.findIndex(n => n[0] === '?'), 1);
        // (a wall wider than the standard room takes each side's run again toward the middle, a tile of wall between, while a whole
        // run still fits: his demo's 29- and 39-wide rooms, 2026-12-02. The optional pieces stay out of the repeats.)
        const runW = list.reduce((a, n) => a + wide(n), 0), plain = list.filter(n => n[0] !== '?');
        const plainW = plain.reduce((a, n) => a + wide(n), 0);
        if (W >= 24 && plainW >= 5) for (let rep = 1, at = runW; rep < 6 && at + 1 + plain.reduce((a, n) => a + wide(n.replace(/^\?/, '')), 0) <= room; rep++) { list = list.concat(['|'], plain); at += 1 + plain.reduce((a, n) => a + wide(n.replace(/^\?/, '')), 0); }
        for (const name of list) {
          if (name === '|') { x = right ? x - 1 : x + 1; used += 1; continue; }
          const nm = name.replace(/^\?/, ''), hang = nm[0] === '@', t = hang ? nm.slice(1) : nm, sp = S.spec(t);
          if (!sp) continue;
          const px = right ? x - sp.w + 1 : x;
          if (hang) { hung.push({ t, px, w: sp.w, right }); continue; }
          if (used + sp.w > half || !clearsNorthDoor(px, sp.w) || !freeOf(sp, px, backRow(sp))) break;
          if (!add(t, px, backRow(sp), 0)) break;
          depth = Math.max(depth, sp.h); used += sp.w; x = right ? px - 1 : px + sp.w;
        }
      });
      // (a piece hung on both sides hangs on both or neither: the wall stays mirrored, the studio's pinboards, 2026-11-30)
      const clear = h => clearsNorthDoor(h.px, h.w);
      for (const h of hung) { const twin = hung.find(o => o !== h && o.t === h.t && o.right !== h.right); if (clear(h) && (!twin || clear(twin))) add(h.t, h.px, R.y1, 0); }
    }
    if (motif.length && !back.sides) walkWall(motif, back.fill ? 40 : motif.length, back.fill ? freeOf : (sp, x, y) => shortOfCorners(sp, x) && freeOf(sp, x, y));
    // ...and on toward the corners with the style's own wall pieces, so the wall reads as fitted out, not as a centrepiece and a gap
    // (a window's width short of the corner pieces: a wall furnished corner to corner could never take a hallway north)
    // (a back wall the style lists piece for piece takes none: his target office's cabinets stand hard together, 2026-11-28)
    if (recipe.back && !back.sides) walkWall((back.wall || dress.wall || []).filter(t => S.spec(t)), 24, (sp, x, y) => shortOfCorners(sp, x) && standsAt(sp, x, y));
    // ---- vignettes
    // The mirror axis and the collision test must see the same plan view
    // that the builder will reserve. A turned booth is one tile across.
    const oriented = (t, r) => {
      const sp = S.spec(t);
      return sp && (r & 1) && S.footprintAt ? Object.assign({}, sp, S.footprintAt(t, r)) : sp;
    };
    const mirrored = v => ({ id: v.id, w: v.w, h: v.h, wall: v.wall, p: v.p.map(([t, x, y, r]) => {
      const sp = oriented(t, r); if (!sp) return [t, x, y, r];
      const nr = r === 1 ? 3 : r === 3 && (!S.facings || S.facings(t).includes(1)) ? 1 : r;
      return [(PAIRS[t] && S.spec(PAIRS[t]) ? PAIRS[t] : twinOf(S, t)) || t, v.w - x - sp.w, y, nr];
    }) });
    const placeSet = (v, ax, ay) => {
      const ps = v.p.map(([t, x, y, r]) => { const sp = oriented(t, r); return sp ? { t, x: ax + x, y: ay + y, r: r || 0, sp } : null; }).filter(Boolean);
      if (!ps.length) return false;
      const solid = p => p.sp.blocks !== false && !p.sp.stack && p.sp.mount !== 'surface';
      // every solid piece has its floor, or the group does not stand here at all: half a group reads as a mistake
      if (ps.some(p => solid(p) && !freeOf(p.sp, p.x, p.y))) return false;
      // (its rug too, and whatever of it stands on the deck and not on one of its own tables: a music corner stood in a corner
      // without its rug or its amp, because a corner plant already held one tile of each)
      const hosted = p => (p.sp.stack || p.sp.mount === 'surface') && ps.some(q => q !== p && q.sp.surface && p.x >= q.x && p.x + p.sp.w <= q.x + q.sp.w && p.y >= q.y && p.y + p.sp.h <= q.y + q.sp.h);
      if (ps.some(p => !solid(p) && !hosted(p) && blocks(p.sp, p.x, p.y))) return false;
      const rank = p => p.sp.flat ? 0 : (p.sp.stack || p.sp.mount === 'surface') ? 2 : 1;
      let n = 0;
      for (const p of ps.slice().sort((a, b) => rank(a) - rank(b))) if (add(p.t, p.x, p.y, p.r)) n++;
      return n > 0;
    };
    const vs = names => (names || []).map(n => V[n]).filter(Boolean);
    const pieces = (v, ax, ay) => v.p.map(([t, x, y, r]) => { const sp = oriented(t, r); return sp ? { x: ax + x, y: ay + y, sp } : null; }).filter(Boolean);
    const solidPiece = p => p.sp.blocks !== false && !p.sp.stack && p.sp.mount !== 'surface' && !p.sp.flat;
    let hero = null;
    const groups = [];   // every group that stood, in order, by its VIGNETTES id: what a test (and a render sheet) reads to see variety
    const top = R.y1 + depth + 1, northLane = northDoors.length ? 3 : 0;
    const inRoomR = (x, y) => x >= R.x1 && x <= R.x2 && y >= R.y1 && y <= R.y2;
    // A small room with a doorway in its front wall has three clear rows, and both of a lounge's sofas need four: it stood a
    // television wall and nothing else. So when neither hero fits, the room's own floor groups are tried, the largest first.
    const lesser = vs(recipe.fill).filter((v, i, all) => !v.wall && all.indexOf(v) === i && vs(recipe.hero).indexOf(v) < 0).sort((a, b) => b.w * b.h - a.w * a.h);
    // (a thin work room, a band no centre group fits, stands its painted workstations in a row as its centre: his demo's desk
    // strips, 2026-12-02. The run below repeats it down the band.)
    const bandDesk = H <= 7 && W >= 20 && recipe.must ? vs(recipe.must.v).slice(0, 1) : [];
    const AISLE = 2, RUN_M = 5, longRoom = (W >= 26 || (H <= 7 && W >= 16)) && W >= 2 * H;
    const fitsN = (v, n) => n * v.w + (n - 1) * AISLE <= W - 2 * RUN_M;
    // (outside the standard family, the shapes his demo adds: the rules below that make a room denser apply only to these)
    const shaped = W >= 20 || H >= 13 || W <= 10 || H <= 7, tallRun = H >= 18 && H >= 2 * W - 4, deep = shaped && H >= 13 && !longRoom && !tallRun && !recipe.single;
    // 2. a band's workstations stand in pairs, two hard together, then the aisle
    const paired = v => ({ id: v.id, w: 2 * v.w, h: v.h, p: v.p.concat(v.p.map(([t, x, y, r]) => [t, x + v.w, y, r])) });
    const bandUnits = bandDesk.map(v => 2 * (2 * v.w) + AISLE <= W - 2 * RUN_M ? paired(v) : v);
    // (9. a narrow tall column stacks single desks down its middle, each with its chair, cut from its own centre group: a seven-wide
    // pod in a ten-wide column leaves no aisle and the column's doorways cross it, his concept code lab stacks one desk a row)
    const narrowRun = tallRun && W >= 8 && W <= 12;
    const soloOf = v => { for (const [t, x, y, r] of v.p) { if (!/chair|stool/.test(t)) continue; const d = v.p.find(([u, ux, uy]) => uy === y - 1 && !/chair|stool/.test(u) && S.spec(u) && ux <= x && ux + S.spec(u).w - 1 >= x); if (d && S.spec(d[0]).w >= 2) return { id: v.id, w: S.spec(d[0]).w, h: 2, p: [d.slice(0, 1).concat([0, 0], d.slice(3)), [t, x - d[1], 1].concat(r == null ? [] : [r])] }; } return null; };
    const solos = narrowRun ? vs(recipe.hero).map(soloOf).filter(Boolean).slice(0, 1) : [];
    for (const v of solos.concat(bandUnits, vs(recipe.hero), narrowRun ? [] : lesser)) {
      if (W <= 7 && H >= 13) break;   // (10. a gallery's middle is its walkway)
      if (v.w > W - 2) continue;
      // (a band's workstation set may seat its crew on the front row: the band has no front units to keep it for)
      const y0 = Math.max(top, R.y1 + northLane), span = R.y2 - (bandUnits.indexOf(v) >= 0 ? 0 : 1) - y0 + 1;
      if (v.h > span) continue;
      // (high in the room, a tile under the back wall's pieces: the floor guide round it fits above the front units, and the
      // front of the room keeps its rows for them)
      const gTop = R.y1 + depth, gRows = R.y2 - 3 - gTop + 1;
      // (two and not three: the pair stands either side of the middle, the first of them here)
      const twoUp = longRoom && !recipe.single && fitsN(v, 2) && !fitsN(v, 3);
      // (1. a deep room whose floor holds two rows of the group stands the first high, the second below it)
      const hiY = Math.max(y0, gTop + 1), twoRows = deep && 2 * v.h + 1 <= R.y2 - 4 - hiY + 1;
      const ax = twoUp ? R.x1 + ((W - (2 * v.w + AISLE)) >> 1) : R.x1 + ((W - v.w) >> 1), ay = twoRows || narrowRun ? hiY : Math.max(y0, Math.min(gTop + 1 + Math.max(0, (gRows - v.h - 2) >> 1), y0 + Math.max(0, (span - v.h) >> 1)));
      const tries = [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [-2, 0], [2, 0], [-3, 0], [3, 0], [-4, 0], [4, 0], [-2, 1], [2, 1], [-2, -1], [2, -1], [-5, 0], [5, 0], [-5, 1], [5, 1]];
      // Where the chart and a two-tile console share the only two rows,
      // reserve a third tile at the console end so crew can reach its seat.
      if (v.id === 'holo_nav' && northDoors.length && W - v.w === 3 && span === v.h) tries.unshift([-1, 0]);
      for (const [dx, dy] of tries) if (ax + dx >= R.x1 && ax + dx + v.w - 1 <= R.x2 && ay + dy >= top && ay + dy + v.h - 1 <= R.y2 && placeSet(v, ax + dx, ay + dy)) { hero = { x: ax + dx, y: ay + dy, w: v.w, h: v.h, v, twoUp, twoRows }; groups.push(v.id); break; }
      if (hero) break;
    }
    /* A LONG ROOM REPEATS ITS CENTRE (2026-12-02, Andrew's demo station: 39 x 4 bands, 29 x 10 halls, 10 x 28 columns). One centre
       group in a room twice the standard length is an island in a bare hall. Where the room runs on past the group, the same group
       stands again along the long axis, two tiles of aisle between, in mirrored pairs (or not at all) so the room stays balanced,
       and never into the rows and columns its corner and side units take. The run is then the room's centre: the floor guide rings
       it and the doorways' walks stop at its edge. */
    if (hero && !recipe.single) {
      const v = hero.v, mv = mirrored(v), runs = [hero], runM = bandUnits.indexOf(v) >= 0 ? 2 : RUN_M;
      const okAt = (u, x, y) => { const ps = pieces(u, x, y); return ps.length && ps.every(p => !solidPiece(p) || standsAt(p.sp, p.x, p.y)) && (() => {
        for (let yy = y - 1; yy <= y + u.h; yy++) for (let xx = x - 1; xx <= x + u.w; xx++) { if (xx >= x && xx < x + u.w && yy >= y && yy < y + u.h) continue; const o = occ.get(tileKey(xx, yy)); if (inRoomR(xx, yy) && o && o !== 'flat') return false; }
        return true; })(); };
      // (each next pair a little further out when a doorway's walk crosses its spot: the run steps past the walk, it does not end at it)
      // (each side steps past its own doorway walk: a front door on one side of a band otherwise ended the whole run)
      // (the second of a pair, the mirror of the first across the room's middle)
      if (hero.twoUp) { const rx = R.x1 + R.x2 - (hero.x + v.w - 1); if (rx >= hero.x + v.w + 1 && okAt(mv, rx, hero.y)) { placeSet(mv, rx, hero.y); runs.push({ x: rx, y: hero.y, w: v.w, h: v.h }); groups.push(v.id); } }
      // (11. the run mirrors across the room's middle: each unit's twin is its mirror, so a doorway walk on one side leaves both
      // spots bare, and a centre a doorway pushed off the middle stands its own twin first, or stands alone, 2026-12-02)
      else if (longRoom) {
        const tw = x => R.x1 + R.x2 - (x + v.w - 1), tx = tw(hero.x);
        let L = hero.x, go = true;
        if (tx >= hero.x + v.w + 1 || tx + v.w + 1 <= hero.x) {
          if (okAt(mv, tx, hero.y)) { placeSet(mv, tx, hero.y); runs.push({ x: tx, y: hero.y, w: v.w, h: v.h }); groups.push(v.id); L = Math.min(hero.x, tx); } else go = false;
        }
        while (go) {
          let lx = null;
          for (let d = 0; d <= 4 && lx === null; d++) { const x = L - v.w - AISLE - d; if (x < R.x1 + runM) break; if (okAt(mv, x, hero.y) && okAt(v, tw(x), hero.y)) lx = x; }
          if (lx === null) break;
          placeSet(mv, lx, hero.y); placeSet(v, tw(lx), hero.y); runs.push({ x: lx, y: hero.y, w: v.w, h: v.h }, { x: tw(lx), y: hero.y, w: v.w, h: v.h }); groups.push(v.id, v.id);
          L = lx;
        }
      }
      // (1. the second row of a deep room, a tile of aisle under the first)
      else if (hero.twoRows) { const dy = hero.y + v.h + 1; if (dy + v.h - 1 <= R.y2 - 4 && okAt(v, hero.x, dy)) { placeSet(v, hero.x, dy); runs.push({ x: hero.x, y: dy, w: v.w, h: v.h }); groups.push(v.id); } }
      // (a tall room's run goes on down it: its centre stands high under the back wall, and this view mirrors left and right only)
      else if (H >= 18 && H >= 2 * W - 4) for (let k = 1, next = hero.y + v.h + AISLE; ; k++) {
        let dy = null;   // (null, not -1: a room above the station origin has rows below zero)
        for (let d = 0; d <= 3 && dy === null; d++) if (next + d + v.h - 1 <= R.y2 - 5 && okAt(v, hero.x, next + d)) dy = next + d;
        if (dy === null) break;
        placeSet(v, hero.x, dy); runs.push({ x: hero.x, y: dy, w: v.w, h: v.h }); groups.push(v.id);
        next = dy + v.h + AISLE;
      }
      if (runs.length > 1) {
        const x1 = Math.min(...runs.map(q => q.x)), y1 = Math.min(...runs.map(q => q.y)), x2 = Math.max(...runs.map(q => q.x + q.w)), y2 = Math.max(...runs.map(q => q.y + q.h));
        hero = { x: x1, y: y1, w: x2 - x1, h: y2 - y1, v, run: runs.length };
      }
    }
    layLanes(hero);
    /* THE FLOOR GUIDE (2026-11-27). All four of his reference rooms paint a thin amber line round the main group, cornered off,
       with the group's seats inside it: open floor inside the line reads as a zone kept clear, not as floor nobody used. Two
       tiles out from the group each side, one above and below, smaller when that will not fit; never into the rows the front
       units take, never closer than three tiles to a side wall. Nothing solid stands on the line (it joins the lanes). */
    let guide = null;
    // what the room is FOR stands whatever else fits: a prop is a capability, and a lab with no desk is a lie about what it can do
    // (a painted room's must names its painted desk first and the terminal it replaced after: a room too small for the painted
    // desk's corner set still stands the terminal set, 2026-12-01)
    const queuedMust = recipe.must && !c.placed.concat(c.existing || []).some(p => recipe.must.needs.indexOf(p.t) >= 0) ? vs(recipe.must.v) : [];
    const solidAt = (x, y) => { const o = occ.get(tileKey(x, y)); return !!o && o !== 'flat'; };
    const inRoom = (x, y) => x >= R.x1 && x <= R.x2 && y >= R.y1 && y <= R.y2;
    /* THE ORDER (2026-11-27, Andrew, of the dense rooms: "a complete clusterfuck disaster mess of a room. Absolutely not" — beside
       four reference rooms where "everything looked so neat together"). The fill stood each group in whatever floor was largest
       next, so every room was a scatter of unrelated islands at random spots, and the passes that packed it denser (small pieces
       jammed against whatever stood, storage up the side walls, grates in rows) made the scatter worse, not fuller. What the
       reference does instead, and a hand-placed lab with these same pieces proved reads as clean: a full back wall, ONE centre
       group, and everything else in fixed places mirrored across the room. A unit in each front corner, a unit against each
       side wall, a unit either side of the centre in a big room, a plant in each front corner. Each unit is one group of pieces
       that touch (a bench, its table and its stool), with clear deck all round it, and the same group on both sides. A slot
       nothing fits stays empty: bare deck in a mirrored room reads as floor, a stray piece reads as a mess. */
    const twinX = (ax, w) => R.x1 + R.x2 - (ax + w - 1);
    // a group stands here only whole, on its own floor, with clear deck all round it (inside the room): what makes it a unit
    const canSet = (v, ax, ay, along) => {
      if (ax < R.x1 || ay < (along ? R.y1 + 1 : top) || ax + v.w - 1 > R.x2 || ay + v.h - 1 > R.y2) return false;
      const ps = pieces(v, ax, ay);
      if (!ps.length) return false;
      const hosted = p => (p.sp.stack || p.sp.mount === 'surface') && ps.some(q => q !== p && q.sp.surface && p.x >= q.x && p.x + p.sp.w <= q.x + q.sp.w && p.y >= q.y && p.y + p.sp.h <= q.y + q.sp.h);
      for (const p of ps) {
        if (solidPiece(p) ? !standsAt(p.sp, p.x, p.y) : (!hosted(p) && blocks(p.sp, p.x, p.y))) return false;
        if (p.sp.flat) for (let j = 0; j < p.sp.h; j++) for (let i = 0; i < p.sp.w; i++) if (occ.has(tileKey(p.x + i, p.y + j)) || belts[tileKey(p.x + i, p.y + j)]) return false;
      }
      // (a unit of a side column stands hard against the one above it and the back corner: a wall lined end to end is the point)
      if (!along) for (let y = ay - 1; y <= ay + v.h; y++) for (let x = ax - 1; x <= ax + v.w; x++) {
        if (x >= ax && x < ax + v.w && y >= ay && y < ay + v.h) continue;
        if (inRoom(x, y) && (solidAt(x, y) || belts[tileKey(x, y)])) return false;
      }
      if (along) for (let y = ay; y < ay + v.h; y++) if (solidAt(ax + v.w, y)) return false;
      return true;
    };
    // each side wall keeps three clear tiles in a row somewhere, so a hallway can still be opened into the room
    const keepsWallRun = extra => {
      for (const x of [R.x1, R.x2]) {
        let run = 0, best = 0;
        for (let y = R.y1; y <= R.y2; y++) { if (solidAt(x, y) || belts[tileKey(x, y)] || extra.has(tileKey(x, y))) run = 0; else best = Math.max(best, ++run); }
        if (best < 3) return false;
      }
      return true;
    };
    const tilesOf = (v, ax, ay, into) => { for (const p of pieces(v, ax, ay)) if (solidPiece(p)) for (let j = 0; j < p.sp.h; j++) for (let i = 0; i < p.sp.w; i++) into.add(tileKey(p.x + i, p.y + j)); return into; };
    const canPair = (v, ax, ay, along) => {
      const mx = twinX(ax, v.w), mv = mirrored(v);
      if (mx <= ax + v.w || !canSet(v, ax, ay, along) || !canSet(mv, mx, ay, along)) return false;
      return keepsWallRun(tilesOf(mv, mx, ay, tilesOf(v, ax, ay, new Set())));
    };
    const used = new Set(), stood = new Map(), spent = v => !v.repeat && (stood.get(v.id) || 0) >= 1;
    if (hero) { stood.set(hero.v.id, 1); used.add(hero.v); }
    let turn = seed;
    // the next group in turn that fits one of a slot's spots, stood there and mirrored across the room
    // (the room's own groups in turn first, its spare groups only after: a lab took a break bench before its microscopes)
    const fillSlot = (pool, spots, name, single) => {
      // (a group the room has not got yet before a second of anything, even one a room may have several of: a garden stood three plant beds)
      const own = pool.filter(v => !v.spare), turned = own.map((_, k) => own[(turn + k) % own.length]);
      const order = turned.filter(v => !stood.has(v.id)).concat(turned.filter(v => stood.has(v.id)), pool.filter(v => v.spare));
      for (let k = 0; k < order.length; k++) {
        const v = order[k];
        if (!v || v.wall || spent(v)) continue;
        for (const [ax, ay] of spots(v)) {
          if (!canPair(v, ax, ay)) continue;
          placeSet(v, ax, ay); placeSet(mirrored(v), twinX(ax, v.w), ay);
          if (name) { groups.push(v.id); stood.set(v.id, (stood.get(v.id) || 0) + 1); used.add(v); }
          turn = turn + k + 1;
          return { v, ax, ay };
        }
      }
      // a doorway on one side takes that side's spot: each side then stands what fits it, so the room stays balanced
      if (!single) return null;
      let got = null;
      for (const right of [false, true]) {
        let done = false;
        for (let k = 0; k < order.length && !done; k++) {
          const v = order[k];
          if (!v || v.wall || (spent(v) && !(got && got.v.id === v.id))) continue;
          // (a unit wider than half the room has no side of its own: the other side's would stand over it, 2026-12-02)
          if (2 * v.w > W) continue;
          for (const [ax, ay] of spots(v)) {
            const u = right ? mirrored(v) : v, x = right ? twinX(ax, v.w) : ax;
            if (!canSet(u, x, ay) || !keepsWallRun(tilesOf(u, x, ay, new Set()))) continue;
            placeSet(u, x, ay);
            if (name && !(got && got.v.id === v.id)) { groups.push(v.id); stood.set(v.id, (stood.get(v.id) || 0) + 1); used.add(v); }
            if (!got) { got = { v, ax, ay, single: true }; turn = turn + k + 1; }
            done = true; break;
          }
        }
      }
      return null;
    };
    // (a unit whose stool sits in its bottom row never stands with it on the front wall's row: a seat there is dropped, and
    // his reference desks keep their stools in the open with the deck lights below them)
    const seatLow = v => v.p.some(([t, , y]) => { const sp = S.spec(t); return y === v.h - 1 && sp && sp.use && sp.use.kind === 'seat'; });
    const corner = v => (seatLow(v) ? [0, -1, -2] : [0, -1, 1, -2]).map(d => [R.x1, R.y2 - v.h + d]).filter(([, y]) => y + v.h - 1 <= R.y2);
    let cornerTop = R.y2 + 1;
    const side = v => { const out = []; for (let ay = top; ay + v.h - 1 <= cornerTop - 2; ay++) out.push([R.x1, ay]); return out; };
    const sideLow = v => side(v).reverse();
    const flank = v => {
      if (!hero) return [];
      const out = [];
      for (const ay of [hero.y + hero.h - v.h, hero.y, hero.y + ((hero.h - v.h) >> 1)]) for (let gap = 1; gap <= 4; gap++) out.push([hero.x - gap - v.w, ay]);
      return out;
    };
    // (sized before the front units stand: they take the spot beside it, so in a short room the frame reaches down between them,
    // as his reference lab's does, and the units stand a row nearer the front wall. A frame that would leave the room's first unit
    // no pair of front corners (a narrow room, its door's walkway beside one corner) waits until the units stand, then fits round them)
    // (its four corner tiles are where the line is cut off on the slant: a unit may stand over one, as his reference lab's front
    // desks stand over the frame's lower corners, the line running on behind them)
    const cornerOf = (g, x, y) => (x === g.x || x === g.x + g.w - 1) && (y === g.y || y === g.y + g.h - 1);
    const layGuide = keepsFront => {
    // (a style whose painting rings a wide centre group close to its side units says how near: his target office, 2026-11-28)
    const gm = recipe.guideIn || 3;
    if (hero && !guide && S.spec('floor_guide') && !recipe.noGuide) {
      const solidOn = (x, y) => { const o = occ.get(tileKey(x, y)); return !!o && o !== 'flat'; };
      for (const [mx, mt, mb] of [[2, 1, 1], [2, 1, 2], [1, 1, 1], [1, 1, 2]]) {
        const g = { x: hero.x - mx, y: hero.y - mt, w: hero.w + 2 * mx, h: hero.h + mt + mb };
        // (a centre group half a tile off the middle of the room, an odd group in an even room, still gets a frame centred in the
        // room: one more column on its short side, so the line mirrors the walls, 2026-11-28)
        if ((R.x2 - R.x1 + 1 - g.w) % 2 === 1) { if (R.x1 + R.x2 - (2 * g.x + g.w - 1) > 0) g.w++; else { g.x--; g.w++; } }
        if (g.x < R.x1 + gm || g.x + g.w - 1 > R.x2 - gm || g.y < R.y1 + 1 || g.y + g.h - 1 > R.y2 - 1) continue;
        let clear = true;
        for (let y = g.y; y < g.y + g.h && clear; y++) for (let x = g.x; x < g.x + g.w; x++) {
          const edge = (x === g.x || y === g.y || x === g.x + g.w - 1 || y === g.y + g.h - 1) && !cornerOf(g, x, y);
          if (edge && (solidOn(x, y) || belts[tileKey(x, y)])) { clear = false; break; }
        }
        if (!clear) continue;
        const added = [];
        for (let y = g.y; y < g.y + g.h; y++) for (let x = g.x; x < g.x + g.w; x++) if ((x === g.x || y === g.y || x === g.x + g.w - 1 || y === g.y + g.h - 1) && !cornerOf(g, x, y) && !lane.has(tileKey(x, y))) { lane.add(tileKey(x, y)); added.push(tileKey(x, y)); }
        const first = keepsFront && (queuedMust[0] || vs(recipe.slots && recipe.slots.corner)[0]);
        if (first && !corner(first).slice(0, queuedMust[0] ? 4 : 1).some(([ax, ay]) => canPair(first, ax, ay))) { for (const k of added) lane.delete(k); continue; }
        guide = g; break;
      }
    }
    };
    layGuide(true);
    // the equipment first, in the room's own slots; anywhere it fits only when no slot takes it
    let mustDone = !queuedMust.length;
    const hasNeed = () => recipe.must && c.placed.some(p => recipe.must.needs.indexOf(p.t) >= 0);
    if (!mustDone) {
      // (in the style's own order: its first unit is the one its rooms were drawn round)
      const was = turn; turn = 0;
      // (a style may say where its equipment goes first: the painted work rooms keep their front corners for the painted desks and
      // stand the crew's own desk against a side wall, 2026-11-30)
      const spots = { corner, side, flank, low: v => side(v).filter(([, ay]) => ay + v.h - 1 <= R.y2 - 3).reverse() }, at = (recipe.must.at || ['corner', 'side', 'flank']).map(k => spots[k]).filter(Boolean);
      let got = null, inCorner = false; for (const sp of at) { got = fillSlot(queuedMust, sp, true); if (got) { inCorner = sp === corner; break; } }
      turn = was;
      if (got) { mustDone = hasNeed(); if (inCorner) cornerTop = Math.min(cornerTop, got.ay); }
    }
    for (const v of queuedMust) {
      if (mustDone) break;
      for (let y = top; !mustDone && y + v.h - 1 <= R.y2; y++) for (let x = R.x1; !mustDone && x + v.w - 1 <= R.x2; x++) if (canSet(v, x, y) && placeSet(v, x, y)) { mustDone = hasNeed(); groups.push(v.id); }
    }
    // still nothing (a small room, its floor all doorway): the piece itself, wherever the room's own rules let it stand
    if (!mustDone && queuedMust.length) {
      // (the last-named need first: a painted room names its painted desk, then the smaller terminal that fits a cramped room, 2026-12-01)
      for (const t of recipe.must.needs.slice().reverse()) {
        const sp = S.spec(t);
        for (let y = R.y1; sp && !mustDone && y + sp.h - 1 <= R.y2; y++) for (let x = R.x1; !mustDone && x + sp.w - 1 <= R.x2; x++) if (!blocks(sp, x, y)) mustDone = add(t, x, y, 0);
      }
    }
    /* WALL GROUPS STAND AGAINST THE BACK WALL (2026-11-22, Andrew: "it makes everything ugly"). A bar, a row of lockers, a vending
       machine and a fridge are tall pieces drawn face-on, and the only wall this view shows behind a piece is the north one. So
       they take the back wall, from each corner inward, a pairing group with its twin across the room. */
    const queue = vs(recipe.fill);
    // (a back wall with pieces under its windows is furnished already: a fridge and a vending machine there took the window run)
    for (const v of queue) {
      if (!v.wall || used.has(v) || (back.under && back.under.length)) continue;
      let ok = false;
      for (let k = 0; k <= W - v.w - 2 && !ok; k++) for (const [x, east] of [[R.x1 + 1 + k, false], [R.x2 - k - v.w, true]]) {
        // (a clear tile either side of the centre piece: a fridge hard against the whiteboard hides its edge)
        // (a composed back wall, corner pieces and windows, keeps its windows: a wall group stands between them and the centre)
        if (dress.backCorner && !shortOfCorners(v, x)) continue;
        if ((centre.length && x + v.w - 1 >= spanL - 1 && x <= spanR + 1) || !clearsNorthDoor(x, v.w) || !placeSet(east ? mirrored(v) : v, x, R.y1)) continue;
        ok = true; used.add(v); groups.push(v.id); stood.set(v.id, 1);
        const mx = R.x1 + R.x2 - (x + v.w - 1);
        if (v.pair && Math.abs(mx - x) >= v.w && clearsNorthDoor(mx, v.w)) placeSet(east ? v : mirrored(v), mx, R.y1);
        break;
      }
    }
    // the slots, in order: front corners, side walls, beside the centre, and a second unit down each side wall of a tall room
    const pool = queue.filter(v => !v.wall).concat(vs(recipe.spare || []).filter(v => !v.wall && queue.indexOf(v) < 0).map(v => Object.assign({}, v, { spare: true })));
    turn = seed % Math.max(1, pool.length);
    const slotPool = name => { const ids = recipe.slots && recipe.slots[name]; return ids ? vs(ids).filter(v => !v.wall) : pool; };
    // (a front corner the room's equipment already holds takes nothing more: a second unit stood half way up one side wall only,
    // where the floor guide left room on that side and not the other)
    // (a style's front corners try its painted unit first, whatever the turn: each target room has one, 2026-11-28)
    const turnWas = turn; turn = 0;
    const atCorner = cornerTop > R.y2 ? fillSlot(slotPool('corner'), corner, true, true) : null;
    turn = turnWas;
    if (atCorner) cornerTop = Math.min(cornerTop, atCorner.ay);
    layGuide(false);
    // (3. a shaped room's front row between its corners takes a mirrored pair of the room's own working units, as his concept
    // rooms stand sample benches and editor desks there, 2026-12-02. Never across the front wall's open middle.)
    if (shaped && W >= 14 && H >= 9 && cornerTop <= R.y2) {
      const pool = vs(recipe.must && recipe.must.v).map(v => Object.assign({}, v, { repeat: true })).concat(slotPool('corner'), slotPool('side')).filter((v, i, a) => a.indexOf(v) === i && !v.wall);
      const frontIn = v => { const out = []; for (const dy of [0, -1, 1, -2, -3]) { const ay = cornerTop + dy; if (ay + v.h - 1 > R.y2 || ay < top) continue; const q = R.x1 + ((W >> 2) - (v.w >> 1)), xs = []; for (let ax = R.x1 + 2; ax + v.w - 1 <= midX - 1; ax++) xs.push(ax); xs.sort((m, n) => Math.abs(m - q) - Math.abs(n - q)); for (const ax of xs) out.push([ax, ay]); } return out; };   // (nearest a quarter of the way across first)
      for (let k = 0; k < 2 && fillSlot(pool, frontIn, true); k++);
    }
    /* THE SIDE COLUMNS (2026-11-27). In every reference room the side walls are lined from the back corner down: a unit right
       under the corner, the next hard against it, and so on, then a short clear stretch of wall (where a hallway can still come
       in), then the front unit. A style with a column stands it here; one without keeps the single side unit. */
    const col = recipe.slots && recipe.slots.column;
    let atSide = null, colEnd = null;
    // (a doorway beside a unit refuses its front row, the stools, not the unit: his target arcade keeps its bar on the door side,
    // 2026-11-30)
    const seatless = v => {
      // (only the small pieces on its front row, the stools: a bed dropped from its unit left its cart and drip stand alone)
      const p = v.p.filter(([t, , y, r]) => { const sp = oriented(t, r) || {}; return y + (sp.h || 1) < v.h || (sp.w || 1) * (sp.h || 1) > 1; });
      if (!p.length || p.length === v.p.length) return null;
      const h = p.reduce((n, [t, , y, r]) => Math.max(n, y + ((oriented(t, r) || {}).h || 1)), 1);
      return Object.assign({}, v, { h, p });
    };
    const sideOf = (v, right) => {
      const at = u => { const x = right ? twinX(R.x1, u.w) : R.x1; return canSet(u, x, y0, true) && keepsWallRun(tilesOf(u, x, y0, new Set())) ? { u, x } : null; };
      let y0 = 0;
      return y => { y0 = y; const u = right ? mirrored(v) : v, s = seatless(v); return at(u) || (s ? at(right ? mirrored(s) : s) : null); };
    };
    if (col) {
      // (it starts under whatever stands in the back corner: a cafe's vending machine is two tiles deep)
      let y = R.y1 + 1;
      while (y < R.y2 && (solidAt(R.x1, y) || solidAt(R.x2, y))) y++;
      // (a back-corner piece boxed in by the cabinet beside it keeps the tile under it open, or nobody could walk up to it)
      if (y === R.y1 + 1 && solidAt(R.x1, R.y1) && solidAt(R.x1 + 1, R.y1)) y++;
      for (const id of col.back || []) {
        const v = V[id]; if (!v || y + v.h - 1 > cornerTop - 4) continue;
        if (canPair(v, R.x1, y, true)) { placeSet(v, R.x1, y); placeSet(mirrored(v), twinX(R.x1, v.w), y); }
        else {
          // (a doorway in one side wall takes that side's first unit only: a cafe with a hatch on the right still stands its left booth)
          const l = sideOf(v, false)(y), r = sideOf(v, true)(y);
          if (!l && !r) continue;
          if (l) placeSet(l.u, l.x, y); if (r) placeSet(r.u, r.x, y);
        }
        groups.push(id); stood.set(id, 1);
        atSide = { v, ax: R.x1, ay: y }; y += v.h; break;
      }
      for (const id of col.mid || []) {
        const v = V[id]; if (!v || y + v.h - 1 > cornerTop - 4) continue;
        if (canPair(v, R.x1, y, true)) { placeSet(v, R.x1, y); placeSet(mirrored(v), twinX(R.x1, v.w), y); }
        else {
          // a doorway in one side wall takes that side's place: the other side still stands its unit (his reference lab's right
          // wall is a door, its left wall lined all the way down)
          const l = sideOf(v, false)(y), r = sideOf(v, true)(y);
          if (!l && !r) continue;
          if (l) placeSet(l.u, l.x, y); if (r) placeSet(r.u, r.x, y);
        }
        groups.push(id); y += v.h;
        if (!atSide) atSide = { v, ax: R.x1, ay: y - v.h };
      }
      // (a tall room lines its side walls on down with the same units, back then mid in turn, while a pair still fits above the
      // front corner units: his demo's 10 x 28 and 6 x 16 rooms, 2026-12-02)
      // (past a row the centre run takes, it steps on down: a tall room's column stands above and below its centre groups)
      // (at most two more, three tiles of open wall before each: lined wall to wall, a 10 x 35 column read as a fence, 2026-12-02)
      // (4. a shaped room runs it on down from 13 tall, one tile between, each next unit the next in turn: his concept code lab and
      // newsroom line their walls with racks, shelves, a coffee bar and beanbags in rhythm, 2026-12-02)
      const gapY = shaped ? 1 : 3, cap = shaped ? 8 : 2;
      if (atSide && (H >= 18 || (shaped && H >= 13))) for (let rep = 0, more = 0, last = y, turnC = 0, ids = (col.back || []).concat(col.mid || []); rep < 40 && more < cap && y < cornerTop - 4; rep++) {
        let stoodOne = false;
        for (let q = 0; q < ids.length; q++) {
          const id = ids[(turnC + q) % ids.length], v = V[id]; if (!v || y + v.h - 1 > cornerTop - 4) continue;
          if (!v.repeat && groups.filter(g => g === id).length >= 2) continue;   // (a group stands at most twice: the rhythm turns to the next unit)
          if (!canPair(v, R.x1, y, true)) continue;
          if (y < last + gapY) continue;
          placeSet(v, R.x1, y); placeSet(mirrored(v), twinX(R.x1, v.w), y); groups.push(id); y += v.h; last = y; more++; turnC += q + 1; stoodOne = true; break;
        }
        if (!stoodOne) y++;
      }
      if (atSide) colEnd = y;
    } else atSide = fillSlot(slotPool('side'), side, true, true);
    if (W >= 16) fillSlot(slotPool('flank'), flank, true);
    if (atSide && !col && H >= 13) fillSlot(slotPool('side'), sideLow, true);
    /* 5. THE REST OF THE BACK WALL (2026-12-02, his concept rooms: furnished corner to corner, a doorway in its middle or not). In a
       shaped room what is left of the back row takes the style's own wall pieces, the tallest first, in mirrored pairs from the
       corners in, hard together. A wall with no doorway keeps its middle three tiles open, where a hallway can still come in. */
    if (shaped && recipe.back) {
      const wallList = [...new Set([].concat(dress.backCorner || [], dress.wall || [], dress.sides || []))].map(t => [t, S.spec(t)]).filter(([t, sp]) => sp && !sp.flat && sp.mount !== 'wall' && sp.w <= 3 && sp.h <= 3 && !/plant|monstera|palm|fern|bonsai|cactus/.test(t)).sort((a, b) => b[1].h - a[1].h);
      const keepMid = x => !northDoors.length && x >= midX - 1 && x <= midX + 1;
      const fitsBack = (sp, x) => { for (let i = 0; i < sp.w; i++) if (keepMid(x + i)) return false; return clearsNorthDoor(x, sp.w) && standsAt(sp, x, R.y1); };
      for (let x = R.x1, n = 0; wallList.length && x <= midX - 1; ) {
        let stood = false;
        for (let k = 0; k < wallList.length && !stood; k++) {
          const [t, sp] = wallList[(n + k) % wallList.length], mx = R.x1 + R.x2 - x - sp.w + 1;
          if (mx <= x + sp.w - 1 || !fitsBack(sp, x) || !fitsBack(sp, mx)) continue;
          if (add(t, x, R.y1, 0)) { add((PAIRS[t] && S.spec(PAIRS[t]) ? PAIRS[t] : twinOf(S, t)) || t, mx, R.y1, 0); x += sp.w; n += k + 1; stood = true; }
        }
        if (!stood) x++;
      }
    }
    // a side wall nothing took: one piece of the room's own storage against it, the same both sides
    if (!atSide) {
      const one = (dress.sides || []).map(t => { const sp = S.spec(t); return sp ? { id: null, w: sp.w, h: sp.h, p: [[t, 0, 0]] } : null; }).filter(Boolean);
      fillSlot(one, side, false);
    }
    // The standard 18 by 11 rooms have space between the corner stations
    // and the guide. Keep this part of the design tied to the actual centre
    // group so a small fallback never inherits a large room's machinery.
    const stations = hero && WORK_AREAS[hero.v.id];
    if (stations && W >= 16 && H >= 10 && !hero.run && !hero.twoUp && !hero.twoRows) {
      const { island, bench, service } = stations;
      const pairAt = (v, cols, rows) => {
        // Omit the whole assembly if the catalog lacks even one component.
        const fits = ([t, x, y]) => {
          const sp = S.spec(t);
          return sp && sp.tier !== 'functional' && x + sp.w <= v.w && y + sp.h <= v.h;
        };
        if (!v.p.every(fits)) return;
        const right = mirrored(v);
        if (!right.p.every(fits)) return;
        for (const row of rows) for (const col of cols) {
          const x = R.x1 + col, y = R.y1 + row, east = twinX(x, v.w);
          if (col < 1 || east - x - v.w < 4 || row < 2 || y + v.h > R.y2) continue;
          if (!pieces(v, x, y).every(p => standsAt(p.sp, p.x, p.y)) ||
              !pieces(right, east, y).every(p => standsAt(p.sp, p.x, p.y))) continue;
          // Maintain approach space along the two long edges of the counter.
          let blocked = false;
          for (const left of [x, east]) for (let i = left; i < left + v.w; i++) {
            if (solidAt(i, y - 1) && solidAt(i, y + v.h)) blocked = true;
          }
          if (blocked) continue;
          placeSet(v, x, y);
          placeSet(right, east, y);
          return;
        }
      };
      // The benches can join a longer counter at the outside edge. The inner
      // walk to the centre stays four tiles wide even when both benches fit.
      const col = Math.floor(W / 2) - 2 - bench.w;
      pairAt(bench, [col, col - 1], [H - 2 - bench.h, H - 1 - bench.h, H - 3 - bench.h]);
      const row = hero.y - R.y1;
      pairAt(island, [2, 1, 3], [row, 2, row - 1, row + 1, row + 2, H - 4]);
      pairAt(service, [1, 2, 3], [H - 3 - service.h, H - 4 - service.h, 2, 3, H - 2 - service.h]);
    }
    // a plant in each front corner
    {
      const t = (dress.corner || 'tallplant'), sp = S.spec(t);
      // (only into an open corner: a plant tucked behind a corner unit's stool was a piece nobody could walk up to)
      const open = x0 => { for (const [dx, dy] of [[1, 0], [2, 0], [0, -1], [1, -1], [2, -1]]) { const x = x0 === R.x1 ? R.x1 + dx : R.x2 - dx; if (solidAt(x, R.y2 + dy)) return false; } return true; };
      if (sp && sp.w === 1 && open(R.x1) && open(R.x2) && canPair({ w: 1, h: sp.h, p: [[t, 0, 0]] }, R.x1, R.y2)) { add(t, R.x1, R.y2, 0); add(t, R.x2, R.y2, 0); }
    }
    // A shift in progress. A bench keeps its notes beside the instruments.
    // Always use the model's real surface and rider checks, including the
    // second tile of a loose paper spread. A laid place never takes a rider.
    const spread = S.spec('research_papers');
    const notes = spread && spread.stack && spread.w===2 && hero &&
      /^(orrery_core|culture_core|chem_core|schematic_core|starmap_core|study_hall|data_core_hero|plot_table)$/.test(hero.v.id);
    let leftNotes = false;
    const topList = (dress.tops || []).filter(t => { const sp = S.spec(t); return sp && sp.w === 1 && sp.h === 1 && (sp.stack || sp.mount === 'surface'); });
    if (topList.length) {
      // something on every table: a bare table top reads as a room nobody works in. A long table keeps one tile clear.
      const rides = sp => !!(sp && (sp.stack || sp.mount === 'surface')), taken = new Set();
      for (const p of c.placed) if (rides(S.spec(p.t))) for (let i = 0; i < (p.w || 1); i++) taken.add(tileKey(p.x + i, p.y));
      let n = seed % topList.length;
      for (const p of c.placed.slice()) {
        // (a table painted laid, its glasses and pads drawn on it, takes nothing more: his target boardroom, 2026-11-28)
        const sp = S.spec(p.t); if (!sp || !sp.surface || sp.laid) continue;
        const free = []; for (let i = 0; i < p.w; i++) if (!taken.has(tileKey(p.x + i, p.y))) free.push(p.x + i);
        if (notes && !leftNotes && free.length>=3 && free[1]===free[0]+1 &&
            add('research_papers',free[0],p.y,0)) {
          for (const x of free.splice(0,2)) taken.add(tileKey(x,p.y));
          leftNotes = true;
        }
        while (free.length > (p.w >= 3 ? 1 : 0)) { const x = free.shift(); if (add(topList[n++ % topList.length], x, p.y, 0)) taken.add(tileKey(x, p.y)); }
      }
    }
    // ---- light: real sources in the darkest places beside what stands, so a room has pools instead of one flat wash
    const emit = S.EMIT || {};
    const lights = () => { const out = []; for (const p of c.placed) if (emit[p.t]) out.push({ x: p.x + (p.w || 1) / 2, y: p.y + (p.h || 1) / 2 }); for (const p of c.existing || []) if (emit[p.t]) out.push({ x: p.x + (p.w || 1) / 2, y: p.y + (p.h || 1) / 2 }); return out; };
    // (a style may name its own lamp: his target den and library light their corners with a brass arc lamp, warm, where the
    // deck's own floor light glows cold cyan; his working rooms and garden with an amber deck light, 2026-11-30)
    const lampId = dress.lamp && S.spec(dress.lamp) ? dress.lamp : 'arc_floorlight';
    const lampSp = S.spec(lampId), lamps = Math.max(2, Math.round(area / 55));
    // (2026-11-22: in PAIRS, mirrored across the room. One at a time, each in the darkest spot left, they landed anywhere: beside one
    // chair of six, under a table's end. A lamp either side of the room reads as lighting; a lone one reads as something dropped.)
    if (lampSp) for (let n = 0; n < lamps; n += 2) {
      const have = lights();
      const okAt = (x, y) => {
        const k = tileKey(x, y);
        if (occ.has(k) || lane.has(k) || !freeOf(lampSp, x, y) || (x !== R.x1 && x !== R.x2)) return false;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const o = occ.get(tileKey(x + dx, y + dy)); if (o && o !== 'flat') return true; }
        return false;
      };
      const far = (x, y) => have.length ? Math.min(...have.map(h => Math.hypot(h.x - x - 0.5, h.y - y - 0.5))) : 99;
      let best = null;
      for (let y = R.y1 + 1; y <= R.y2 - 2; y++) for (let x = R.x1; x < R.x1 + R.x2 - x; x++) {   // (not beside a front-corner plant: it boxed one in)
        const mx = R.x1 + R.x2 - x;
        if (mx - x < 4 || !okAt(x, y) || !okAt(mx, y) || !keepsWallRun(new Set([tileKey(x, y), tileKey(mx, y)]))) continue;
        const d = Math.min(far(x, y), far(mx, y));
        if (!best || d > best.d) best = { x, mx, y, d };
      }
      if (!best || best.d < 5) break;
      add(lampId, best.x, best.y, 0); add(lampId, best.mx, best.y, 0);
    }
    // ---- THE DENSE STANDARD: the deck. Grates either side of the main group, hardware in mirrored pairs across the open floor,
    // a drain run and the style's stencil at the front. All of it is walked over, so it may lie in a doorway's lane.
    {
      const deckAt = (x, y) => { const k = tileKey(x, y); return x >= R.x1 && x <= R.x2 && y >= R.y1 && y <= R.y2 && !occ.has(k) && !belts[k]; };
      const lay = (t, x, y) => { const sp = S.spec(t); if (!sp || !sp.flat) return false; for (let j = 0; j < sp.h; j++) for (let i = 0; i < sp.w; i++) if (!deckAt(x + i, y + j)) return false; return add(t, x, y, 0); };
      const layPair = (t, x, y) => {
        const sp = S.spec(t); if (!sp || !sp.flat) return false;
        const mx = R.x1 + R.x2 - x - sp.w + 1; if (mx - x <= sp.w) return false;
        for (let j = 0; j < sp.h; j++) for (let i = 0; i < sp.w; i++) if (!deckAt(x + i, y + j) || !deckAt(mx + i, y + j)) return false;
        return add(t, x, y, 0) && add(t, mx, y, 0);
      };
      const onLine = (t, x, y) => { if (!guide) return false; const sp = S.spec(t); for (let j = 0; j < sp.h; j++) for (let i = 0; i < sp.w; i++) { const xx = x + i, yy = y + j; if (xx >= guide.x && xx < guide.x + guide.w && yy >= guide.y && yy < guide.y + guide.h && (xx === guide.x || yy === guide.y || xx === guide.x + guide.w - 1 || yy === guide.y + guide.h - 1)) return true; } return false; };
      const pairs = (dress.pair || []).filter(t => S.spec(t));
      if (pairs.length && hero) {
        // either side of the main group, inside its guide line
        const sp = S.spec(pairs[0]), y = hero.y + Math.max(0, (hero.h - sp.h) >> 1);
        for (const gap of [0, 1]) { const x = hero.x - sp.w - gap, mx = hero.x + hero.w + gap; if (!onLine(pairs[0], x, y) && !onLine(pairs[0], mx, y) && deckAt(x, y) && deckAt(mx, y) && lay(pairs[0], x, y)) { lay(pairs[0], mx, y); break; } }
      }
      // the clear stretch of each side wall under its column: a grate in it, so it reads as floor kept clear, not as a gap
      const grate = S.spec('floor_grate');
      if (colEnd != null && grate && cornerTop - colEnd >= 3) layPair('floor_grate', R.x1 + 1, colEnd);
      /* WARM DECK LIGHTS (2026-11-28, from his target rooms): small amber lights set in the deck, above and below each side grate, and
         either side of every doorway's threshold. Flat, walked over, and each one a real warm light in the room. */
      if (S.spec('deck_light')) {
        if (colEnd != null && grate && cornerTop - colEnd >= 3) { layPair('deck_light', R.x1 + 1, colEnd - 1); layPair('deck_light', R.x1 + 1, colEnd + grate.h); }
        for (const side of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
          const on = doors.filter(d => (d.dx || 0) === side[0] && (d.dy || 0) === side[1]);
          if (!on.length) continue;
          if (side[1]) { const lo = Math.min(...on.map(d => d.x)), hi = Math.max(...on.map(d => d.x)), y = side[1] > 0 ? R.y1 : R.y2; lay('deck_light', lo - 1, y); lay('deck_light', hi + 1, y); }
          else { const lo = Math.min(...on.map(d => d.y)), hi = Math.max(...on.map(d => d.y)), x = side[0] > 0 ? R.x1 : R.x2; lay('deck_light', x, lo - 1); lay('deck_light', x, hi + 1); }
        }
      }
      // the front: a drain grille either side of the front doorway
      const front = dress.front && S.spec(dress.front);
      if (front) for (const d of doors.filter(q => q.dy < 0 && q.y === R.y2)) {
        const lo = doors.filter(q => q.dy < 0 && q.y === R.y2).reduce((m, q) => Math.min(m, q.x), d.x);
        if (d.x !== lo) continue;
        let done = false;
        for (const x of [lo - front.w, lo - front.w - 1]) if (x > R.x1 + 1 && layPair(dress.front, x, R.y2)) { done = true; break; }   // (one out when a deck light holds the threshold)
        if (done) break;
      }
      // the style's stencil on the room's axis, in front of the main group: only where the axis falls on a tile
      const fy = guide ? guide.y + guide.h - 2 : R.y2 - 2;
      if (dress.decal && fy > top && (W & 1)) lay(dress.decal, midX, fy);
      // the guide itself: laid last, over the grates inside it (deck paint lies over deck paint), only its line kept as taken
      if (guide) {
        const before = new Set(); for (let y = guide.y; y < guide.y + guide.h; y++) for (let x = guide.x; x < guide.x + guide.w; x++) if (occ.get(tileKey(x, y)) === 'flat') { before.add(tileKey(x, y)); occ.delete(tileKey(x, y)); }
        const ok = add('floor_guide', guide.x, guide.y, 0, { w: guide.w, h: guide.h });
        for (let y = guide.y; y < guide.y + guide.h; y++) for (let x = guide.x; x < guide.x + guide.w; x++) {
          const k = tileKey(x, y), edge = x === guide.x || y === guide.y || x === guide.x + guide.w - 1 || y === guide.y + guide.h - 1;
          if (before.has(k)) occ.set(k, 'flat'); else if (ok && !edge && occ.get(k) === 'flat') occ.delete(k);
        }
      }
    }
    /* UNDER THE WINDOWS (2026-11-28, Andrew of the target cafe and lounge: "its the back walls ... that look so perfect"). A window
       is flat and hangs high on the wall face (world.js WALL_HUNG), so the open stretch either side of the centre takes a window
       AND a run of low pieces under it: a cafe's counters, a lounge's cabinets. Mirrored, or not at all. */
    let underDone = false;
    if (back.under && recipe.back && !back.fill && S.spec('viewport')) {
      const vp = S.spec('viewport'), under = back.under.map(t => S.spec(t) ? t : null).filter(Boolean);
      // (the right side may take its own pieces, the same widths in the same order: a lounge's records left, its aquarium right)
      const twinList = (back.underTwin || []).filter(t => S.spec(t)), sameW = twinList.length === under.length && twinList.every((t, i) => S.spec(t).w === S.spec(under[i]).w);
      const twinOfUnder = i => (sameW ? twinList : under)[i];
      const uw = under.reduce((n, t) => n + S.spec(t).w, 0);
      const open = x => !solidAt(x, R.y1) && !belts[tileKey(x, R.y1)] && clearsNorthDoor(x, 1);
      let a = R.x1; while (a < midX && !open(a)) a++;
      let b = a; while (b + 1 < midX && open(b + 1)) b++;
      const n = b - a + 1;
      // (a stretch too short for a window still takes its low pieces: his reference medical room stands a bed between the corner
      // plant and the specimen tube, with no window over it, 2026-11-30)
      const win = n >= vp.w;
      if (open(a) && n >= uw && clearsNorthDoor(a, n) && clearsNorthDoor(twinX(a, n), n)) {
        // (a back-corner piece with a side column under it keeps the tile beside it open: boxed in, nobody could walk up to it)
        const boxed = a === R.x1 + 1 && solidAt(R.x1, R.y1) && solidAt(R.x1, R.y1 + 1) && n > uw;
        const ux = boxed ? a + 1 + ((n - 1 - uw) >> 1) : a + ((n - uw) >> 1);
        let x = ux, fits = true;
        under.forEach((t, i) => { const sp = S.spec(t), tw = S.spec(twinOfUnder(i)); if (!freeOf(sp, x, R.y1) || !freeOf(tw, twinX(x, sp.w), R.y1)) fits = false; x += sp.w; });
        // (and only while the back wall keeps three open tiles in a row: a wall furnished corner to corner can never take a hallway
        // north, and the builder then refuses to move a room there, 2026-11-30)
        if (fits) {
          const taken = new Set(); let tx = ux;
          under.forEach((t, i) => { const w = S.spec(t).w; for (let k = 0; k < w; k++) { taken.add(tx + k); taken.add(twinX(tx, w) + k); } tx += w; });
          let run = 0, best = 0;
          for (let xx = R.x1; xx <= R.x2; xx++) { if (taken.has(xx) || solidAt(xx, R.y1) || belts[tileKey(xx, R.y1)]) run = 0; else best = Math.max(best, ++run); }
          if (best < 3) fits = false;
        }
        if (fits) {
          x = ux;
          under.forEach((t, i) => { const sp = S.spec(t); if (add(t, x, R.y1, 0)) add(twinOfUnder(i), twinX(x, sp.w), R.y1, 0); x += sp.w; });
          const cx = a + ((n - vp.w) >> 1);
          if (win && add('viewport', cx, R.y1, 0)) add('viewport', twinX(cx, vp.w), R.y1, 0);
          // a brass sconce on the wall beside each window, on the side toward the middle of the room (his target cafe and lounge
          // light the wall between the windows; the outer side is the corner piece's)
          const sx = cx + vp.w;
          if (win && S.spec('wall_sconce') && sx < midX && twinX(sx, 1) > sx && clearsNorthDoor(sx, 1) && clearsNorthDoor(twinX(sx, 1), 1) && add('wall_sconce', sx, R.y1, 0)) add('wall_sconce', twinX(sx, 1), R.y1, 0);
          underDone = true;
        }
      }
    }
    // a window over each open stretch of the back wall left wide enough for one, the same both sides
    {
      const vp = S.spec(dress.window === undefined ? 'viewport' : dress.window);
      if (vp && recipe.back && !back.fill && !underDone) {
        const freeRow = (x, w) => { for (let i = 0; i < w; i++) { const k = tileKey(x + i, R.y1); if (occ.has(k) || belts[k] || lane.has(k)) return false; } return true; };
        for (let x = cl; x + vp.w - 1 < midX; x++) {
          const mx = twinX(x, vp.w);
          if (mx <= x + vp.w - 1 || !freeRow(x, vp.w) || !freeRow(mx, vp.w) || !clearsNorthDoor(x, vp.w) || !clearsNorthDoor(mx, vp.w)) continue;
          // centred in its stretch: the run of open wall it stands in, both ends
          let a = x, b = x + vp.w - 1; while (a - 1 >= R.x1 && freeRow(a - 1, 1)) a--; while (b + 1 < midX && freeRow(b + 1, 1)) b++;
          const cx = a + ((b - a + 1 - vp.w) >> 1), cmx = twinX(cx, vp.w);
          if (freeRow(cx, vp.w) && freeRow(cmx, vp.w) && add(dress.window || 'viewport', cx, R.y1, 0)) add(dress.window || 'viewport', cmx, R.y1, 0);
          break;
        }
      }
    }
    // ---- the inlay: the hero stands on its own field of another floor, one tile proud of it. A one-tile ring and door runners were
    // tried first: once a palette's accent could actually be seen they read as hazard tape
    const paint = [];
    if (recipe.accent && hero) {
      const list = [];
      for (let y = hero.y - 1; y <= hero.y + hero.h; y++) for (let x = hero.x - 1; x <= hero.x + hero.w; x++) if (x >= R.x1 && x <= R.x2 && y >= R.y1 && y <= R.y2) list.push([x, y]);
      if (list.length) paint.push({ style: recipe.accent, tiles: list });
    }
    return { hero: hero ? { x: hero.x, y: hero.y, w: hero.w, h: hero.h } : null, paint, groups, added: c.placed.length - placedBefore };
  }

  /* ---------- CRITIQUE ---------- */
  const TABLETOP = new Set(['research_papers', 'mug', 'bookstack', 'figurine', 'desklamp', 'radio', 'deskterminal', 'modelship', 'lavalamp', 'plasmaglobe', 'microscope', 'vial_rack', 'desk_monitor']);
  const bboxOfRoom = r => { const xs = r.rects.map(q => q.x1), ys = r.rects.map(q => q.y1), xe = r.rects.map(q => q.x2), ye = r.rects.map(q => q.y2); return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xe), y2: Math.max(...ye) }; };

  /* one room: { name, score, metrics, findings }. findings are ordered worst first, each one sentence naming a tile and a fix. */
  function critiqueRoom(st, env, room, doorsOf) {
    const S = env.PropSprites, B = bboxOfRoom(room), W = B.x2 - B.x1 + 1, H = B.y2 - B.y1 + 1;
    const inRoom = (x, y) => st.roomAt(x, y) === room.id;
    let area = 0; const grid = [];
    for (let y = 0; y < H; y++) { grid.push([]); for (let x = 0; x < W; x++) { const ok = inRoom(x + B.x1, y + B.y1); grid[y].push(!ok); if (ok) area++; } }
    const props = st.props().filter(p => st.roomAt(p.x, p.y) === room.id);
    const belts = st.serialize().belts || {};
    const spec = p => (S && S.spec ? S.spec(p.t) : null) || {};
    const isFlat = p => !!spec(p).flat, isTop = p => !!(spec(p).stack || spec(p).mount === 'surface') && TABLETOP.has(p.t);
    const solid = props.filter(p => !isFlat(p) && !isTop(p));
    let cover = 0;
    for (const p of props) {
      if (isTop(p) || p.t === 'floor_guide') continue;   // (a guide line is paint round a group, not floor anything holds)
      const a = (p.w || 1) * (p.h || 1); cover += isFlat(p) ? a * 0.4 : a;
      for (let yy = p.y; yy < p.y + (p.h || 1); yy++) for (let xx = p.x; xx < p.x + (p.w || 1); xx++) { const gx = xx - B.x1, gy = yy - B.y1; if (grid[gy] && gx >= 0 && gx < W) grid[gy][gx] = true; }
    }
    let onBelt = 0;
    for (const k of Object.keys(belts)) { const [x, y] = k.split(',').map(Number); if (inRoom(x, y)) { onBelt++; const gx = x - B.x1, gy = y - B.y1; grid[gy][gx] = true; } }
    const isWorks = room.kind === 'factory' && props.some(p => ['bay', 'intake', 'outbox'].indexOf(p.t) >= 0);
    const metrics = { tiles: area, pieces: props.length, kinds: new Set(props.map(p => p.t)).size, coverage: +(area ? (cover + onBelt) / area : 0).toFixed(3) };
    const empty = largestRect(grid, W, H);
    metrics.largestEmpty = empty ? +(empty.area / Math.max(1, area)).toFixed(3) : 0;
    const emit = (S && S.EMIT) || {};
    metrics.lights = props.filter(p => emit[p.t]).length;
    const findings = [];
    const say = (weight, text, code) => findings.push({ weight, text, code });
    const at = p => '(' + p.x + ', ' + p.y + ')';
    if (area >= 60 && !props.length) say(40, room.name + ' is bare: nothing stands in it. Furnish it with a style or a refit.', 'bare');
    else if (area >= 60 && !isWorks) {
      if (metrics.coverage < 0.1) say(30, room.name + ' reads empty: only ' + Math.round(metrics.coverage * 100) + '% of its floor holds anything. Group more pieces around what it is for.', 'sparse');
      else if (metrics.coverage < 0.17) say(16, room.name + ' reads thin at ' + Math.round(metrics.coverage * 100) + '% of its floor. Add a second group of furniture.', 'thin');
      if (metrics.coverage > 0.55) say(18, room.name + ' is crowded at ' + Math.round(metrics.coverage * 100) + '% of its floor. Take pieces out so it can be walked.', 'crowded');
      if (empty && empty.area >= 30 && metrics.largestEmpty > 0.3) say(18, room.name + ' has dead floor: ' + empty.w + ' × ' + empty.h + ' clear tiles at (' + (empty.x + B.x1) + ', ' + (empty.y + B.y1) + '). Give that floor a purpose.', 'dead-floor');
      if (metrics.kinds > 0 && metrics.kinds < 4 && props.length >= 3) say(8, room.name + ' repeats itself: ' + metrics.kinds + ' kinds of piece. Mix in what the room is for.', 'monotone');
    }
    // a small thing lying on the deck: papers, a mug, a lamp with no table under it
    const tables = props.filter(p => spec(p).surface || /table|desk|bench|bar$/.test(p.t));
    const onTable = q => tables.some(t => q.x >= t.x && q.x < t.x + (t.w || 1) && q.y >= t.y && q.y < t.y + (t.h || 1));
    for (const q of props) if (TABLETOP.has(q.t) && !onTable(q)) say(10, 'The ' + q.t.replace(/_/g, ' ') + ' at ' + at(q) + ' lies on the bare floor. Stand it on a table, or take it up.', 'on-floor');
    // a piece alone in open floor, away from any wall and any other piece
    const nearAny = p => solid.some(q => q !== p && !(q.x > p.x + (p.w || 1) + 1 || q.x + (q.w || 1) < p.x - 1 || q.y > p.y + (p.h || 1) + 1 || q.y + (q.h || 1) < p.y - 1));
    const byWall = p => { for (let x = p.x - 1; x <= p.x + (p.w || 1); x++) for (let y = p.y - 1; y <= p.y + (p.h || 1); y++) if (!inRoom(x, y)) return true; return false; };
    const rugUnder = p => props.some(q => isFlat(q) && p.x >= q.x && p.x < q.x + (q.w || 1) && p.y >= q.y && p.y < q.y + (q.h || 1));
    for (const p of solid) if (spec(p).blocks !== false && !nearAny(p) && !byWall(p) && !rugUnder(p) && (p.w || 1) * (p.h || 1) < 8) say(7, 'The ' + p.t.replace(/_/g, ' ') + ' at ' + at(p) + ' floats alone. Group it with something, or set it against a wall.', 'floating');
    // what crowds a doorway, even where it does not quite block it
    for (const d of doorsOf(room.id)) for (const p of solid) if (spec(p).blocks !== false) {
      const dx = Math.max(p.x - d.x, 0, d.x - (p.x + (p.w || 1) - 1)), dy = Math.max(p.y - d.y, 0, d.y - (p.y + (p.h || 1) - 1));
      if (dx + dy <= 1) { say(9, 'The ' + p.t.replace(/_/g, ' ') + ' at ' + at(p) + ' crowds the doorway at (' + d.x + ', ' + d.y + '). Move it a couple of tiles along.', 'door'); break; }
    }
    if (area >= 80 && props.length && metrics.lights === 0) say(12, room.name + ' has no light of its own, so it is lit flat. Stand a floor light (arc_floorlight) or something that glows beside its main group.', 'unlit');
    // lopsided: the visual weight far from the middle of the room
    if (solid.length >= 4 && !isWorks) {
      let mx = 0, m = 0;
      for (const p of solid) { const a = (p.w || 1) * (p.h || 1); mx += a * (p.x + (p.w || 1) / 2 - B.x1); m += a; }
      const off = Math.abs(mx / m - W / 2) / W;
      metrics.balance = +(1 - off * 2).toFixed(2);
      if (off > 0.22) say(8, room.name + ' is lopsided: its weight sits to the ' + (mx / m < W / 2 ? 'west' : 'east') + '. Balance it with a group on the other side.', 'lopsided');
    }
    findings.sort((a, b) => b.weight - a.weight);
    const seen = {}, kept = findings.filter(f => { seen[f.code] = (seen[f.code] || 0) + 1; return seen[f.code] <= 3; });
    const score = Math.max(0, 100 - findings.reduce((n, f) => n + f.weight, 0));
    return { name: room.name, score, metrics, findings: kept.map(f => f.text) };
  }

  const gradeOf = (score, weakest) => score >= 85 && weakest >= 60 ? 'finished' : score >= 65 ? 'getting there' : 'rough';
  /* the station: every room, then what only shows at the scale of the whole */
  function critique(st, env, doorsOf, opts) {
    const all = st.rooms(), rooms = all.filter(r => r.kind !== 'corridor'), only = opts && opts.room;
    const list = rooms.filter(r => !only || r.id === only || r.name === only).map(r => critiqueRoom(st, env, r, doorsOf));
    const station = [];
    if (!only && rooms.length >= 4) {
      const dims = {}; for (const r of rooms) { const b = bboxOfRoom(r), k = (b.x2 - b.x1 + 1) + 'x' + (b.y2 - b.y1 + 1); dims[k] = (dims[k] || 0) + 1; }
      const top = Math.max(...Object.values(dims));
      if (top === rooms.length) station.push('Every room is the same size, so nothing reads as the heart of the station. Make the room it is for bigger.');
      const decks = new Set(rooms.map(r => r.floorStyle)), kinds = new Set(rooms.map(r => r.wallMat || 'plating'));
      if (decks.size >= rooms.length && rooms.length >= 6) station.push('Every room has its own floor, so the station reads as many places instead of one. Share a palette.');
      if (kinds.size === 1 && decks.size === 1) station.push('Every room shares one floor and one wall, so it reads as a single grey space. Vary them by what each room is for.');
      // what a floor of good rooms can still get wrong: one room stamped twice, or no room that matters more than the rest
      const prints = {};
      for (const r of rooms) { const ts = st.props().filter(p => st.roomAt(p.x, p.y) === r.id).map(p => p.t).sort().join(); if (ts.split(',').length >= 4) (prints[ts] = prints[ts] || []).push(r.name); }
      const twins = Object.values(prints).find(n => n.length > 1);
      if (twins) station.push(twins.slice(0, 3).join(' and ') + ' hold exactly the same furniture, so they read as one room twice. Give each its own purpose.');
      const areas = rooms.map(r => { const b = bboxOfRoom(r); return (b.x2 - b.x1 + 1) * (b.y2 - b.y1 + 1); }).sort((a, b) => a - b);
      if (top !== rooms.length && areas[areas.length - 1] < areas[areas.length >> 1] * 1.3) station.push('No room stands out in size, so nothing reads as the heart of the station. Make the room it is for clearly bigger.');
      const tilesOf = r => r.rects.reduce((n, q) => n + (q.x2 - q.x1 + 1) * (q.y2 - q.y1 + 1), 0);
      const hallTiles = all.filter(r => r.kind === 'corridor').reduce((n, r) => n + tilesOf(r), 0), roomTiles = rooms.reduce((n, r) => n + tilesOf(r), 0);
      if (hallTiles > roomTiles * 0.6) station.push('Corridor covers ' + Math.round(hallTiles * 100 / (hallTiles + roomTiles)) + '% of the floor, so it reads as passages more than places. Bring the rooms closer or choose a tighter plan.');
    }
    const avg = list.length ? Math.round(list.reduce((n, r) => n + r.score, 0) / list.length) : 100;
    const score = Math.max(0, avg - station.length * 6);
    // one poor room stops a station being finished, however good the average
    const weakest = list.length ? list.reduce((a, b) => b.score < a.score ? b : a) : null;
    if (weakest && weakest.score < 60 && score >= 85) station.push(weakest.name + ' scores ' + weakest.score + ' of 100, so the station is not finished until it is fixed.');
    return { score, grade: gradeOf(score, weakest ? weakest.score : 100), station, rooms: list.map(r => ({ name: r.name, score: r.score, coverage: r.metrics.coverage, lights: r.metrics.lights, findings: r.findings })) };
  }

  // the review as the model reads it in a plan or a receipt: the verdict and what to fix first, never a page of it
  function brief(r) {
    if (!r) return null;
    const worst = r.rooms.filter(x => x.findings.length).sort((a, b) => a.score - b.score).slice(0, 6);
    return { score: r.score, grade: r.grade, station: r.station.slice(0, 3), rooms: worst.map(x => ({ name: x.name, score: x.score, fix: x.findings.slice(0, 3) })) };
  }

  return { brief, gradeOf, variantOf, lookOf, VARIANTS, ARCHITECTURES, VIGNETTES: V, RECIPES, SLOTS, THEMES, THEME_ORDER, FAMILY, GUIDE, resolveTheme, themeMenu, themed, themeOfKind, prebuildRooms, compose, critique, critiqueRoom, largestRect, hash };
});
