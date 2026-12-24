package cache

import (
	"context"
	"fmt"
	"github.com/redis/go-redis/v9"
	"testing"
	"time"
)

type rateHook struct {
	calls int
	count int64
	fail  bool
}

func (h *rateHook) DialHook(next redis.DialHook) redis.DialHook { return next }
func (h *rateHook) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}
func (h *rateHook) ProcessHook(_ redis.ProcessHook) redis.ProcessHook {
	return func(_ context.Context, cmd redis.Cmder) error {
		h.calls++
		a := cmd.Args()
		if cmd.Name() != "eval" || len(a) != 5 || fmt.Sprint(a[2]) != "1" || a[3] != Prefix+"rate:example" || fmt.Sprint(a[4]) != "60000" {
			return fmt.Errorf("unexpected operation %s", cmd.Name())
		}
		if h.fail {
			return context.DeadlineExceeded
		}
		h.count++
		cmd.(*redis.Cmd).SetVal(h.count)
		return nil
	}
}
func TestOneRateOperation(t *testing.T) {
	client := redis.NewClient(&redis.Options{})
	defer client.Close()
	h := &rateHook{}
	client.AddHook(h)
	c := &Cache{Client: client}
	for i, want := range []bool{true, true, false} {
		ok, err := c.Allow(context.Background(), "example", 2, time.Minute)
		if err != nil || ok != want || h.calls != i+1 {
			t.Fatalf("step %d allowed=%v calls=%d err=%v", i, ok, h.calls, err)
		}
	}
	h.fail = true
	if _, err := c.Allow(context.Background(), "example", 2, time.Minute); err == nil {
		t.Error("lost Redis error")
	}
	if ok, err := c.Allow(context.Background(), "example", 0, time.Minute); err != nil || !ok || h.calls != 4 {
		t.Error("disabled limit accessed redis")
	}
}

func TestCacheClientDoesNotReplayIncrements(t *testing.T) {
	options := &redis.Options{}
	configureOptions(options)
	client := redis.NewClient(options)
	defer client.Close()
	if client.Options().MaxRetries != 0 {
		t.Fatal("client retries a non-idempotent operation")
	}
}
