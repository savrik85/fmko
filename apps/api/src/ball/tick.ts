/**
 * Okresní ples: jeden krok. Hodinový běh Telefonu se podívá na hodiny a udělá, co je na řadě.
 * Každý krok dohání zpoždění a jde pustit znovu, nic se nezapíše dvakrát.
 */

import { logger } from "../lib/logger";
import { announceBalls, inviteClubs, remindUndecided } from "./invite";
import { resumeNight, seatBall } from "./night";
import { crownKing } from "./vote";
import { M, openBalls, type BallEnv } from "./store";

export async function tickBall(env: BallEnv, now: Date): Promise<void> {
  await announceBalls(env, now);
  for (const ball of await openBalls(env.DB)) {
    try {
      if (ball.status === "announced") {
        await inviteClubs(env, ball, now);
        await remindUndecided(env, ball, now);
        await seatBall(env, ball, now);
      } else if (ball.status === "resolving") {
        await resumeNight(env, ball, now);
      } else {
        await crownKing(env, ball, now);
      }
    } catch (e) {
      // Jeden ples nesmí zastavit druhý; zůstane na řadě pro další hodinu.
      logger.error({ module: M }, `krok plesu ${ball.id}`, e);
    }
  }
}
