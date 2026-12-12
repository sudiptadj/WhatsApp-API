import { Global, Injectable, Module } from '@nestjs/common';
import { EventEmitter } from 'node:events';

@Injectable()
export class EventBusService {
  private readonly emitter = new EventEmitter();

  emit(event: string, payload: unknown) {
    this.emitter.emit(event, payload);
  }

  on<T = unknown>(event: string, listener: (payload: T) => void) {
    this.emitter.on(event, listener);
  }
}

@Global()
@Module({
  providers: [EventBusService],
  exports: [EventBusService],
})
export class EventsModule {}
