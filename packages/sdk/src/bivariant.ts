/**
 * 用方法签名取出函数类型：方法的参数按双向协变检查，具体的实现（模型命令、服务方法）才能放进统一的登记表；
 * 写成属性而不是方法，实现里解构着用（`{ getState, setState }`）才不会被当成丢了 this。
 */
export type BivariantFunction<Args extends unknown[], Result> = {
  method(...args: Args): Result;
}['method'];
