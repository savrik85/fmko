/**
 * Ikony druhů transakcí (názvy jsou ve sdíleném balíku). Sdílí je přehled financí klubu
 * a revize účetnictví u komisaře pro integritu soutěže.
 */

export const TXN_ICONS: Record<string, string> = {
  wage: "💸", sponsor_income: "💰", match_income: "🏟", match_expense: "⚽",
  match_reward: "🏆", training_cost: "🏋", pitch_maintenance: "🌿",
  equipment_expense: "👟", equipment_upgrade: "⬆", stadium_upgrade: "🏗", stadium_refund: "↩",
  pitch_repair: "🛠", pitch_upgrade: "🌿", classified_ad: "📰",
  sponsor_termination: "❌", sponsor_signing: "✍", sponsor_request: "🤲", season_reward: "🏆", event: "⚡",
  transfer_fee: "🤝", transfer_income: "💵", signing_fee: "✍",
  transfer_refund: "↩", transfer_refund_income: "↩",
  loan_fee: "📄", loan_income: "📄", transfer_admin_fee: "🗂",
  concession_wholesale: "📦", concession_income_external: "🏪", concession_income_self: "🍺",
  promotional_campaign: "📢", stadium_visual: "🎨", club_website: "🌐", bus_subsidy: "🚌",
  cash_loan_disbursement: "💳", cash_loan_repayment: "💳", village_brigade: "🔨", village_grant: "🏘️",
  transfer_installment: "🗓️", transfer_installment_income: "🗓️",
  transfer_installment_settlement: "🗓️", transfer_installment_settlement_income: "🗓️",
  sell_on_fee: "📈", sell_on_income: "📈",
  training_compensation: "🌱", training_compensation_income: "🌱",
  manager_social: "🍻", player_bonus: "💵", manager_bet_win: "🍺", manager_bet_loss: "🍺", cup_prize: "🏅", tournament_prize: "⚽", carp_fee: "🐟", carp_prize: "🐟", carp_raffle: "🎟️", ball_tickets: "💃", ball_raffle: "🎟️", ball_gift: "🎁",
  veteran_fee: "👴", veteran_prize: "🏅",
  bet_stake: "🎫", bet_win: "🎫", bet_levy: "🎫", bet_refund: "↩",
  friendly_stake: "🤝", friendly_stake_payout: "🤝",
  staff_wage: "👔", scout_travel: "🚗", staff_signing: "✍", course_fee: "🎓", staff_task: "🧰", disciplinary_fine: "⚖️", fan_relations: "📣",
  coach_course: "🎓", coach_exam_retake: "📝",
  incident_fine: "🧾", incident_deduction: "✂️", incident_recovery: "🚓", incident_advance: "💸", incident_loss: "💸",
  incident_gift: "🎁", wedding_gift: "💍", christmas_gift: "🎁",
  raffle_income: "🎟", youth_academy: "🧒", equipment_purchase: "🛒", equipment_sale: "🏷",
  equipment_pawn: "💍", competition_fee: "🏛", competition_deposit: "🏛",
  competition_grant: "🏛", bet_confiscated: "🚫",
  sponsor_bonus: "🎯", sponsor_penalty: "⚠️",
  // Historické typy z ručních zásahů — kód je už negeneruje, ale v účetnictví klubů leží.
  admin_correction: "🛠", bonus: "🎁", transfer_correction: "↩",
  other: "📋",
};

export { TXN_LABELS } from "@okresni-masina/shared";
