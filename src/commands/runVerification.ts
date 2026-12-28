import * as vscode from 'vscode';
import { FixedTestGenerator } from '../ai/testGenerator';
import { Session } from '../session';
import { TestForgeError } from '../types';
import { verify } from './generateTests';

/** Check the tests under review again, for example after the function changed. No model is involved. */
export async function runVerification(session: Session): Promise<void> {
  const review = session.review;
  if (!review?.result.code) throw new TestForgeError('There are no generated tests to verify. Generate some first.', 'internal');
  if (review.decision === 'accepted') throw new TestForgeError('These tests are already in your project. Generate new ones to verify again.', 'internal');
  const { code, file, qualname, source } = review.result;
  const label = source.endsWith('(checked again)') ? source : `${source} (checked again)`;
  try {
    await verify(
      session,
      { uri: vscode.Uri.joinPath(review.folder.uri, file), qualname },
      new FixedTestGenerator(label, async () => code),
    );
  } catch (error) {
    session.review ??= review; // Keep the earlier result if the re-check could not finish.
    session.notify();
    throw error;
  }
}
