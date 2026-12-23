// 모델을 어디서 받을지 정한다. 두 작업 스레드가 함께 쓴다.
import { env } from '@huggingface/transformers';
import { hostedFetch } from './hosted';

export function setupEnv() {
  env.allowLocalModels = false;
  if (!import.meta.env.PROD) return;
  // Hugging Face 가 *.workers.dev 의 요청을 막아 배포본은 함께 올린 모델을 쓴다
  env.remoteHost = `${location.origin}/models/`;
  env.remotePathTemplate = '{model}/';
  env.fetch = hostedFetch(env.remoteHost);
}
